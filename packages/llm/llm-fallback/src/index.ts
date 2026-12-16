/**
 * User-configured model fallback on the agent loop's request extension
 * points. A limited request continues on the first eligible route of the
 * user's chain inside the same step, a later turn returns to the primary once
 * its cooldown ends, and every route change is a durable `llm/fallback` event
 * appended before the request it explains. Named model combos are selected
 * as models of the virtual `combo` route; each request of a combo Session is
 * served by the combo's first eligible entry, and every change of entry is a
 * durable `llm/combo` event.
 *
 * @module @squidharness/squid-llm-fallback
 */

import { randomUUID } from 'node:crypto'
import type { Context, Events, Volatile } from '@squidharness/cordis'
import z from '@squidharness/schemastery'
import type { Agent, RequestErrorAction } from '@squidharness/squid-agent'
import {
  COMBO_EXHAUSTED_CODE,
  LlmError,
  type AdapterRegistrationHandle,
  type LlmCallConfig,
  type LlmResolvedModelInfo,
  type Message,
} from '@squidharness/squid-llm'
import type { Session } from '@squidharness/squid-session'
import type {} from '@squidharness/squid-session-projection'
import type {} from '@squidharness/squid-system-prompt'
import type {} from '@squidharness/squid-token-meter/client'
import type {} from '@squidharness/cordis-plugin-loader'
import { ComboId, FallbackId } from './brand.ts'
import {
  COMBO_PROVIDER,
  ComboAdapter,
  offeredRoute,
  requireCombo,
  type ComboSnapshot,
  type FallbackChainEntry,
  type ModelCombo,
} from './combo-route.ts'
import { fallbackCooldownUntil, routeKey, sameRoute } from './policy.ts'
import { llmFallbackProjection, type LlmFallbackState } from './projection.ts'
import type { FallbackRoute, FallbackSkip, LlmComboEventData, LlmFallbackEventData } from './types.ts'

export type * from './types.ts'
export { ComboId, FallbackId } from './brand.ts'
export { COMBO_PROVIDER, ComboAdapter } from './combo-route.ts'
export type { ComboSnapshot, FallbackChainEntry, ModelCombo } from './combo-route.ts'
export { fallbackCooldownUntil, routeKey, sameRoute } from './policy.ts'
export type { FallbackCooldownPolicy } from './policy.ts'
export { applyFallbackEvent, fallbackView, llmFallbackProjection } from './projection.ts'
export type { ActiveFallback, LlmFallbackState } from './projection.ts'

export const name = 'llm-fallback'
export const inject = ['agents', 'sessionProjections', 'llm']

/** Failure codes that start a fallback unless the Config names others. */
export const DEFAULT_FALLBACK_CODES: readonly string[] = Object.freeze(['RATE_LIMIT', 'QUOTA', 'ACCOUNT_QUOTA'])

/** Cooldown when the provider names no delay unless the Config says otherwise: 5 minutes. */
export const DEFAULT_COOLDOWN_MS = 300_000

/** Upper bound for any cooldown unless the Config says otherwise: 24 hours. */
export const DEFAULT_MAX_COOLDOWN_MS = 86_400_000

/** Live fallback configuration; every field takes effect at the next decision without a remount. */
export interface Config {
  /** Ordered routes tried after the current one fails; empty disables fallback. */
  chain: Volatile<FallbackChainEntry[]>
  /** Named route orders selectable as models of the `combo` route; empty registers no route. */
  combos: Volatile<ModelCombo[]>
  /** Failure codes that start a fallback; non-empty, unique, non-empty items. */
  codes: Volatile<string[]>
  /** Cooldown in milliseconds when the provider names no delay; at most `maxCooldownMs`. */
  defaultCooldownMs: Volatile<number>
  /** Upper bound in milliseconds for any cooldown. */
  maxCooldownMs: Volatile<number>
  /** Whether a later turn returns to the primary once its cooldown ends; combos always prefer their own order. */
  returnToPrimary: Volatile<boolean>
  /** Whether a text-only route may continue a request that carries images. */
  allowTextOnlyWithImages: Volatile<boolean>
}

/** Plain values a profile may give each Config field. */
export type ConfigInput = { [K in keyof Config]?: Config[K] extends Volatile<infer T> ? T : never }

const durationSchema = z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER)

const entrySchema = z.object({
  provider: z.string().min(1).required(),
  model: z.string().min(1).required(),
  reasoningEffort: z.string().min(1),
})

/**
 * Runtime schema for {@link Config}; single-field rules refuse a live edit before persistence.
 * The settings describe sends each transform callback to the browser as source text, and the
 * browser's configuration form runs it outside this module, so a callback uses only built-ins
 * and spells the {@link routeKey} format inline.
 */
export const Config: z<ConfigInput, Config> = z.object({
  chain: z.transform(
    z.array(entrySchema),
    // `required()` refuses null provider and model values before this callback runs.
    (chain) => {
      const routes = chain as FallbackChainEntry[]
      const seen = new Set<string>()
      for (const entry of routes) {
        if (entry.provider === 'combo') throw new TypeError(`$.chain entry combo/${entry.model} names provider combo`)
        const key = JSON.stringify([entry.provider, entry.model])
        if (seen.has(key)) throw new TypeError(`$.chain repeats route ${entry.provider}/${entry.model}`)
        seen.add(key)
      }
      return [...routes]
    },
    true,
  ).default([]).volatile(),
  combos: z.transform(
    z.array(z.object({
      id: z.string().required(),
      name: z.string().required(),
      entries: z.array(entrySchema).default([]),
    })),
    // Each message names the combo and the field; the route provider is spelled inline.
    (value) => {
      const combos = value as ModelCombo[]
      const ids = new Set<string>()
      for (const combo of combos) {
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(combo.id)) {
          throw new TypeError(`$.combos ${JSON.stringify(combo.id)}: id must match ^[a-z0-9][a-z0-9-]{0,63}$`)
        }
        if (ids.has(combo.id)) throw new TypeError(`$.combos ${combo.id}: id repeats another combo`)
        ids.add(combo.id)
        if (combo.name.trim() === '') throw new TypeError(`$.combos ${combo.id}: name must not be empty`)
        const seen = new Set<string>()
        for (const entry of combo.entries) {
          if (entry.provider === 'combo') throw new TypeError(`$.combos ${combo.id}: entries must not name provider combo`)
          const key = JSON.stringify([entry.provider, entry.model])
          if (seen.has(key)) throw new TypeError(`$.combos ${combo.id}: entries repeat route ${entry.provider}/${entry.model}`)
          seen.add(key)
        }
      }
      return combos.map(combo => ({ ...combo, entries: [...combo.entries] }))
    },
    true,
  ).default([]).volatile(),
  codes: z.transform(z.array(z.string().min(1)).min(1), (codes) => {
    if (new Set(codes).size !== codes.length) throw new TypeError('$.codes must not repeat a code')
    return codes
  }, true).default([...DEFAULT_FALLBACK_CODES]).volatile(),
  defaultCooldownMs: durationSchema.default(DEFAULT_COOLDOWN_MS).volatile(),
  maxCooldownMs: durationSchema.default(DEFAULT_MAX_COOLDOWN_MS).volatile(),
  returnToPrimary: z.boolean().default(true).volatile(),
  allowTextOnlyWithImages: z.boolean().default(false).volatile(),
})

/** One decision's view of the Config. */
interface Snapshot {
  chain: readonly FallbackChainEntry[]
  combos: readonly ComboSnapshot[]
  codes: readonly string[]
  defaultCooldownMs: number
  maxCooldownMs: number
  returnToPrimary: boolean
  allowTextOnlyWithImages: boolean
}

function snapshot(config: Config): Snapshot {
  return {
    chain: config.chain.get(),
    combos: config.combos.get(),
    codes: config.codes.get(),
    defaultCooldownMs: config.defaultCooldownMs.get(),
    maxCooldownMs: config.maxCooldownMs.get(),
    returnToPrimary: config.returnToPrimary.get(),
    allowTextOnlyWithImages: config.allowTextOnlyWithImages.get(),
  }
}

/** Non-serializable hooks used to make cooldown timing deterministic in tests. */
export interface FallbackInternals {
  /** Current time in epoch milliseconds. */
  now?: () => number
}

/** Latest turn of a Session and whether a step of that turn has started. */
interface Position {
  turn: number
  stepStarted: boolean
}

/** Routes that failed in one step of one Session. */
interface StepFailures {
  turn: number
  step: number
  keys: Set<string>
}

/** A restore decided by a turn's first-step assembly, applied by that step's first request. */
interface PendingRestore {
  turn: number
}

/**
 * Whether a message sends image bytes; an offloaded image is sent as placeholder text.
 * @param message - one request-surface message.
 * @returns true when any image block is not offloaded.
 */
function sendsImageBytes(message: Message): boolean {
  return message.content.some(block => block.type === 'image' && block.offloaded !== true)
}

function failedRoute(session: Session): FallbackRoute | undefined {
  const header = session.requestHeader()
  /* v8 ignore next -- the loop logs a request header before any request can fail */
  if (header === undefined) return undefined
  const { provider, model, reasoningEffort } = header.config
  return header.adapterDefaults?.reasoningEffort === true || reasoningEffort === undefined
    ? { provider, model }
    : { provider, model, reasoningEffort }
}

function withRoute(proposed: LlmCallConfig, route: FallbackRoute): LlmCallConfig {
  const { reasoningEffort: _inherited, ...rest } = proposed
  return {
    ...rest,
    provider: route.provider,
    model: route.model,
    ...route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort },
  }
}

/** The route chosen by one resolution, and the entries passed over before it in order. */
interface Resolution {
  to?: FallbackRoute
  skipped: FallbackSkip[]
}

/**
 * The message of a request-time `COMBO_EXHAUSTED` failure.
 * @param combo - the exhausted combo.
 * @param skipped - every entry with its reason, in entry order.
 * @returns a message naming the combo and each entry's reason.
 */
function exhaustedMessage(combo: ComboSnapshot, skipped: readonly FallbackSkip[]): string {
  const reasons = skipped.map(skip => `${skip.route.provider}/${skip.route.model} ${skip.reason}`).join(', ')
  return `no model in combo "${combo.name}" is available: ${reasons}`
}

/**
 * Install the fallback listeners, the `llmFallback` projection, and the
 * virtual `combo` route while combos are declared.
 * @param ctx - plugin context that owns the listeners and in-flight decisions.
 * @param config - schema-resolved live configuration.
 * @param internals - non-serializable deterministic hooks for tests.
 * @throws when `defaultCooldownMs` exceeds `maxCooldownMs`.
 */
export function apply(ctx: Context, config: Config, internals: FallbackInternals = {}): void {
  if (config.defaultCooldownMs.get() > config.maxCooldownMs.get()) {
    throw new Error('llm-fallback: defaultCooldownMs must not exceed maxCooldownMs')
  }
  const now = internals.now ?? Date.now
  ctx.sessionProjections.register(llmFallbackProjection)

  const positions = new WeakMap<Session, Position>()
  const stepFailures = new WeakMap<Session, StepFailures>()
  const pendingRestores = new WeakMap<Agent, PendingRestore>()
  // Whether the batch the latest step admits sends image bytes; the batch is
  // committed only after its request is prepared, so the log cannot say yet.
  const admittedImages = new WeakMap<Agent, boolean>()
  const lifetime = new AbortController()
  const active = new Set<Promise<RequestErrorAction>>()

  // The route stays dormant until a combo is declared, and live edits replace
  // its route set so the catalog follows without a remount.
  const comboAdapter = new ComboAdapter(ctx, () => config.combos.get())
  let comboRegistration: AdapterRegistrationHandle | undefined
  function syncComboRoute(): void {
    const routes = config.combos.get().length === 0 ? [] : [COMBO_PROVIDER]
    if (comboRegistration !== undefined) comboRegistration.replace(routes)
    else if (routes.length > 0) comboRegistration = ctx.llm.registerAdapter(routes, comboAdapter)
  }
  syncComboRoute()
  ctx.on('loader/volatile-update', (paths) => {
    if (!paths.some(path => path[0] === 'combos')) return
    try {
      syncComboRoute()
    } catch (error: unknown) {
      ctx.logger.error('llm-fallback: the combo route conflicts with an existing provider route')
      ctx.logger.error(error)
    }
  })

  function stateOf(session: Session): LlmFallbackState {
    // The projection is registered above for this plugin's whole lifetime.
    /* v8 ignore next -- stateOf is undefined only for an unregistered key */
    return ctx.sessionProjections.stateOf(session, 'llmFallback') ?? { cooldowns: {} }
  }

  function failuresIn(session: Session, turn: number, step: number): Set<string> {
    const current = stepFailures.get(session)
    if (current?.turn === turn && current.step === step) return current.keys
    const keys = new Set<string>()
    stepFailures.set(session, { turn, step, keys })
    return keys
  }

  function failedInStep(session: Session, turn: number, step: number): ReadonlySet<string> {
    const current = stepFailures.get(session)
    return current?.turn === turn && current.step === step ? current.keys : new Set()
  }

  function track(operation: Promise<RequestErrorAction>): Promise<RequestErrorAction> {
    const tracked = operation.finally(() => active.delete(tracked))
    active.add(tracked)
    return tracked
  }

  function projectedTokens(session: Session): number | undefined {
    return ctx.sessionProjections.snapshot(session, ['contextPressure']).values.contextPressure?.projectedTokens
  }

  async function skipReason(
    agent: Agent,
    entry: FallbackChainEntry,
    settings: Snapshot,
    signal: AbortSignal,
  ): Promise<{ reason: FallbackSkip['reason'] } | { info: LlmResolvedModelInfo }> {
    let info: LlmResolvedModelInfo
    try {
      info = await ctx.llm.resolveModelInfo(entry.provider, entry.model, signal)
    } catch (error: unknown) {
      ctx.logger.debug('llm-fallback: route %s/%s is unroutable: %o', entry.provider, entry.model, error)
      return { reason: 'unroutable' }
    }
    const contextWindow = info.context?.contextWindow
    const projected = contextWindow === undefined ? undefined : projectedTokens(agent.session)
    if (contextWindow !== undefined && projected !== undefined && contextWindow < projected) {
      return { reason: 'context-window' }
    }
    if (!settings.allowTextOnlyWithImages
      && info.inputModalities !== undefined
      && !info.inputModalities.includes('image')
      && (admittedImages.get(agent) === true || agent.session.deriveMessages().some(sendsImageBytes))) {
      return { reason: 'image-input' }
    }
    return { info }
  }

  /**
   * The one resolution shared by assembly, request, and switch: in order, the
   * first entry that is not cooling and that {@link skipReason} does not skip.
   * @param agent - the Agent whose request is resolved.
   * @param entries - chain or combo entries in order.
   * @param settings - the decision's Config snapshot.
   * @param cooling - whether a route key is cooling or already failed in this step.
   * @param signal - cancellation for the model lookups.
   * @returns the chosen route with its offered effort, and the entries passed over.
   */
  async function resolveEntries(
    agent: Agent,
    entries: readonly FallbackChainEntry[],
    settings: Snapshot,
    cooling: (key: string) => boolean,
    signal: AbortSignal,
  ): Promise<Resolution> {
    const skipped: FallbackSkip[] = []
    // An aborted signal makes each remaining lookup settle promptly; callers discard the result.
    for (const entry of entries) {
      const route: FallbackRoute = { provider: entry.provider, model: entry.model }
      if (cooling(routeKey(entry))) {
        skipped.push({ route, reason: 'cooling' })
        continue
      }
      const verdict = await skipReason(agent, entry, settings, signal)
      if ('reason' in verdict) {
        skipped.push({ route, reason: verdict.reason })
        continue
      }
      return { to: offeredRoute(entry, verdict.info), skipped }
    }
    return { skipped }
  }

  /**
   * The declared, non-empty combo whose serving entry is `route`.
   * @param state - the Session's fold state.
   * @param settings - the decision's Config snapshot.
   * @param route - a proposed, assembled, or failed route.
   * @returns the combo, or undefined when `route` serves no declared combo.
   */
  function servedCombo(
    state: LlmFallbackState,
    settings: Snapshot,
    route: Pick<FallbackRoute, 'provider' | 'model'>,
  ): ComboSnapshot | undefined {
    const serving = state.combo
    if (serving?.route === undefined || !sameRoute(serving.route, route)) return undefined
    return settings.combos.find(combo => combo.id === serving.id && combo.entries.length > 0)
  }

  function servingRoute(state: LlmFallbackState, combo: ComboSnapshot): FallbackRoute | undefined {
    return state.combo?.id === combo.id ? state.combo.route : undefined
  }

  async function decide(
    { agent, turn, step, failure, retryPolicy, signal }: Parameters<Events['agent/request-error']>[0],
    next: () => Promise<RequestErrorAction>,
  ): Promise<RequestErrorAction> {
    const downstream = await next()
    if (downstream?.kind === 'retry' || retryPolicy?.mode === 'always') return downstream
    const settings = snapshot(config)
    const from = failedRoute(agent.session)
    /* v8 ignore next -- see failedRoute */
    if (from === undefined) return downstream
    const state = stateOf(agent.session)
    // A combo's entries are its whole chain, so the global chain never extends it.
    const combo = servedCombo(state, settings, from)
    if (combo === undefined && settings.chain.length === 0) return downstream
    const decidedAt = now()
    const cooldownUntil = fallbackCooldownUntil(failure, settings, decidedAt)
    if (cooldownUntil === undefined) return downstream
    const failed = failuresIn(agent.session, turn, step)
    failed.add(routeKey(from))
    const cooling = (key: string): boolean => failed.has(key) || (state.cooldowns[key] ?? 0) > decidedAt

    if (combo !== undefined) {
      const { to, skipped } = await resolveEntries(agent, combo.entries, settings, cooling, signal)
      if (signal.aborted || lifetime.signal.aborted) return undefined
      const base = { comboId: ComboId(combo.id), turn, step, from, failure, cooldownUntil, skipped }
      if (to === undefined) {
        const exhausted: LlmComboEventData = { ...base, phase: 'exhausted' }
        agent.session.append('llm/combo', exhausted)
        return downstream
      }
      const switched: LlmComboEventData = { ...base, phase: 'switched', to }
      agent.session.append('llm/combo', switched)
      return { kind: 'retry' }
    }

    const episode = state.active !== undefined && state.primary !== undefined
      && (sameRoute(from, state.primary) || sameRoute(from, state.active.route))
      ? { primary: state.primary, fallbackId: state.active.fallbackId }
      : undefined
    const primary = episode?.primary ?? from
    const { to, skipped } = await resolveEntries(agent, settings.chain, settings, cooling, signal)
    if (signal.aborted || lifetime.signal.aborted) return undefined

    const fallbackId = episode?.fallbackId ?? FallbackId(randomUUID())
    const base = { fallbackId, turn, step, from, primary, failure, cooldownUntil, skipped }
    if (to === undefined) {
      const exhausted: LlmFallbackEventData = { ...base, phase: 'exhausted' }
      agent.session.append('llm/fallback', exhausted)
      return downstream
    }
    const switched: LlmFallbackEventData = { ...base, phase: 'switched', to }
    agent.session.append('llm/fallback', switched)
    return { kind: 'retry' }
  }

  /**
   * Route one combo request to its first eligible entry, logging a change of entry first.
   * @throws LlmError `COMBO_EXHAUSTED` after logging `exhausted` when no entry is eligible.
   */
  async function routeCombo(
    { agent, turn, step, signal }: Parameters<Events['agent/request']>[0],
    combo: ComboSnapshot,
    proposed: LlmCallConfig,
  ): Promise<LlmCallConfig> {
    const state = stateOf(agent.session)
    const settings = snapshot(config)
    const failed = failedInStep(agent.session, turn, step)
    const at = now()
    const cooling = (key: string): boolean => failed.has(key) || (state.cooldowns[key] ?? 0) > at
    const { to, skipped } = await resolveEntries(agent, combo.entries, settings, cooling, signal)
    signal.throwIfAborted()
    const comboId = ComboId(combo.id)
    if (to === undefined) {
      const exhausted: LlmComboEventData = { comboId, phase: 'exhausted', turn, step, skipped }
      agent.session.append('llm/combo', exhausted)
      throw new LlmError(exhaustedMessage(combo, skipped), COMBO_EXHAUSTED_CODE)
    }
    const serving = servingRoute(state, combo)
    if (serving === undefined || !sameRoute(serving, to)) {
      const routed: LlmComboEventData = {
        comboId,
        phase: 'routed',
        turn,
        step,
        ...serving === undefined ? {} : { from: serving },
        to,
        skipped,
      }
      agent.session.append('llm/combo', routed)
    }
    return withRoute(proposed, to)
  }

  /**
   * Serve the assembled variables from the combo they name, when they name one.
   * @returns the rewritten assembly, or undefined when no combo entry applies.
   */
  async function assembleCombo(
    agent: Agent,
    state: LlmFallbackState,
    variables: Record<string, string | undefined>,
    signal: AbortSignal,
  ): Promise<FallbackRoute | undefined> {
    const { provider, model } = variables
    if (provider === undefined || model === undefined) return undefined
    const settings = snapshot(config)
    const combo = provider === COMBO_PROVIDER
      ? settings.combos.find(candidate => candidate.id === model && candidate.entries.length > 0)
      : servedCombo(state, settings, { provider, model })
    if (combo === undefined) return undefined
    const at = now()
    const { to } = await resolveEntries(agent, combo.entries, settings, key => (state.cooldowns[key] ?? 0) > at, signal)
    return to
  }

  const disposeSessionEvents = ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/start') positions.set(session, { turn: event.data.turn, stepStarted: false })
    else if (event.type === 'step/start') positions.set(session, { turn: event.data.turn, stepStarted: true })
  })

  const disposePreStep = ctx.on('agent/pre-step', async ({ agent }, next) => {
    const decision = await next()
    admittedImages.set(agent, decision.kind === 'enter' && decision.messages.some(sendsImageBytes))
    return decision
  }, { prepend: true })

  const disposeAssemble = ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    const assembled = await next()
    const agent = context.agent
    if (agent === undefined) return assembled
    const state = stateOf(agent.session)
    let serving: FallbackRoute | undefined
    if (state.active === undefined || state.primary === undefined) {
      serving = await assembleCombo(agent, state, assembled.variables, context.signal ?? lifetime.signal)
      if (serving === undefined) return assembled
    } else {
      serving = state.active.route
      const position = positions.get(agent.session)
      if (position !== undefined && !position.stepStarted && position.turn > state.active.turn) {
        const settings = snapshot(config)
        const primaryCooldown = state.cooldowns[routeKey(state.primary)] ?? 0
        if (settings.returnToPrimary && primaryCooldown <= now()) {
          pendingRestores.set(agent, { turn: position.turn })
          serving = state.primary
        } else {
          pendingRestores.delete(agent)
        }
      }
    }
    return {
      ...assembled,
      variables: { ...assembled.variables, provider: serving.provider, model: serving.model },
    }
  }, { prepend: true })

  const disposeRequest = ctx.on('agent/request', async (payload, next): Promise<LlmCallConfig> => {
    const { agent, turn, step } = payload
    const proposed = await next()
    const state = stateOf(agent.session)
    // A combo request names the combo, or the serving entry or an entry that
    // already failed in this step; a combo removed from the Config passes
    // its serving entry through as an ordinary route.
    if (proposed.provider === COMBO_PROVIDER) {
      return await routeCombo(payload, requireCombo(config.combos.get(), proposed.model), proposed)
    }
    if (state.combo !== undefined) {
      const settings = snapshot(config)
      const combo = servedCombo(state, settings, proposed)
        ?? (failedInStep(agent.session, turn, step).has(routeKey(proposed))
          ? settings.combos.find(candidate => candidate.id === state.combo?.id && candidate.entries.length > 0)
          : undefined)
      if (combo !== undefined) return await routeCombo(payload, combo, proposed)
    }
    const { active: episode, primary } = state
    if (episode === undefined || primary === undefined) return proposed
    if (!sameRoute(proposed, primary) && !sameRoute(proposed, episode.route)
      && !failedInStep(agent.session, turn, step).has(routeKey(proposed))) return proposed
    const pending = pendingRestores.get(agent)
    if (pending !== undefined) pendingRestores.delete(agent)
    if (pending?.turn === turn && step === 1) {
      const restored: LlmFallbackEventData = {
        fallbackId: episode.fallbackId,
        phase: 'restored',
        turn,
        step,
        from: episode.route,
        to: primary,
        primary,
        skipped: [],
      }
      agent.session.append('llm/fallback', restored)
      return withRoute(proposed, primary)
    }
    return withRoute(proposed, episode.route)
  }, { prepend: true })

  const disposeRecovery = ctx.on('agent/request-error', (payload, next: () => Promise<RequestErrorAction>) => {
    // A waterfall may have captured this callback before its registration was
    // removed; a disposed plugin must not start a decision.
    if (lifetime.signal.aborted) return Promise.resolve<RequestErrorAction>(undefined)
    return track(decide(payload, next))
  })

  ctx.effect(() => async () => {
    disposeRecovery()
    disposeRequest()
    disposeAssemble()
    disposePreStep()
    disposeSessionEvents()
    lifetime.abort(new Error('llm-fallback plugin disposed'))
    await Promise.allSettled([...active])
  }, 'llm-fallback: unregister listeners, abort and drain decisions')
}
