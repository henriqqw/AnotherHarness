/**
 * User-configured model fallback on the agent loop's request extension
 * points. A limited request continues on the first eligible route of the
 * user's chain inside the same step, a later turn returns to the primary once
 * its cooldown ends, and every route change is a durable `llm/fallback` event
 * appended before the request it explains.
 *
 * @module @anotherharness/ah-llm-fallback
 */

import { randomUUID } from 'node:crypto'
import type { Context, Events, Volatile } from '@anotherharness/cordis'
import z from '@anotherharness/schemastery'
import type { Agent, RequestErrorAction } from '@anotherharness/ah-agent'
import {
  ReasoningEffortId,
  type LlmCallConfig,
  type LlmResolvedModelInfo,
  type Message,
} from '@anotherharness/ah-llm'
import type { Session } from '@anotherharness/ah-session'
import type {} from '@anotherharness/ah-session-projection'
import type {} from '@anotherharness/ah-system-prompt'
import type {} from '@anotherharness/ah-token-meter/client'
import { FallbackId } from './brand.ts'
import { fallbackCooldownUntil, routeKey, sameRoute } from './policy.ts'
import { llmFallbackProjection, type LlmFallbackState } from './projection.ts'
import type { FallbackRoute, FallbackSkip, LlmFallbackEventData } from './types.ts'

export type * from './types.ts'
export { FallbackId } from './brand.ts'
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

/** One route of the user's fallback chain. */
export interface FallbackChainEntry {
  /** Registered provider route. */
  provider: string
  /** Provider-owned model id. */
  model: string
  /** Effort to request when the model offers it; otherwise the model's default applies. */
  reasoningEffort?: string
}

/** Live fallback configuration; every field takes effect at the next decision without a remount. */
export interface Config {
  /** Ordered routes tried after the current one fails; empty disables fallback. */
  chain: Volatile<FallbackChainEntry[]>
  /** Failure codes that start a fallback; non-empty, unique, non-empty items. */
  codes: Volatile<string[]>
  /** Cooldown in milliseconds when the provider names no delay; at most `maxCooldownMs`. */
  defaultCooldownMs: Volatile<number>
  /** Upper bound in milliseconds for any cooldown. */
  maxCooldownMs: Volatile<number>
  /** Whether a later turn returns to the primary once its cooldown ends. */
  returnToPrimary: Volatile<boolean>
  /** Whether a text-only route may continue a request that carries images. */
  allowTextOnlyWithImages: Volatile<boolean>
}

/** Plain values a profile may give each Config field. */
export type ConfigInput = { [K in keyof Config]?: Config[K] extends Volatile<infer T> ? T : never }

const durationSchema = z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER)

/**
 * Runtime schema for {@link Config}; single-field rules refuse a live edit before persistence.
 * The settings describe sends each transform callback to the browser as source text, and the
 * browser's configuration form runs it outside this module, so a callback uses only built-ins
 * and spells the {@link routeKey} format inline.
 */
export const Config: z<ConfigInput, Config> = z.object({
  chain: z.transform(
    z.array(z.object({
      provider: z.string().min(1).required(),
      model: z.string().min(1).required(),
      reasoningEffort: z.string().min(1),
    })),
    // `required()` refuses null provider and model values before this callback runs.
    (chain) => {
      const routes = chain as FallbackChainEntry[]
      const seen = new Set<string>()
      for (const entry of routes) {
        const key = JSON.stringify([entry.provider, entry.model])
        if (seen.has(key)) throw new TypeError(`$.chain repeats route ${entry.provider}/${entry.model}`)
        seen.add(key)
      }
      return [...routes]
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
  codes: readonly string[]
  defaultCooldownMs: number
  maxCooldownMs: number
  returnToPrimary: boolean
  allowTextOnlyWithImages: boolean
}

function snapshot(config: Config): Snapshot {
  return {
    chain: config.chain.get(),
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

function offeredRoute(entry: FallbackChainEntry, info: LlmResolvedModelInfo): FallbackRoute {
  const requested = entry.reasoningEffort
  const offered = requested !== undefined && info.reasoning?.efforts.some(effort => effort.id === requested) === true
  return offered
    ? { provider: entry.provider, model: entry.model, reasoningEffort: ReasoningEffortId(requested) }
    : { provider: entry.provider, model: entry.model }
}

/**
 * Install the fallback listeners and the `llmFallback` projection.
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
  const lifetime = new AbortController()
  const active = new Set<Promise<RequestErrorAction>>()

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

  function failedInStep(session: Session, turn: number, step: number, route: LlmCallConfig): boolean {
    const current = stepFailures.get(session)
    return current?.turn === turn && current.step === step && current.keys.has(routeKey(route))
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
      && agent.session.deriveMessages().some(sendsImageBytes)) {
      return { reason: 'image-input' }
    }
    return { info }
  }

  async function decide(
    { agent, turn, step, failure, retryPolicy, signal }: Parameters<Events['agent/request-error']>[0],
    next: () => Promise<RequestErrorAction>,
  ): Promise<RequestErrorAction> {
    const downstream = await next()
    if (downstream?.kind === 'retry' || retryPolicy?.mode === 'always') return downstream
    const settings = snapshot(config)
    if (settings.chain.length === 0) return downstream
    const decidedAt = now()
    const cooldownUntil = fallbackCooldownUntil(failure, settings, decidedAt)
    if (cooldownUntil === undefined) return downstream
    const from = failedRoute(agent.session)
    /* v8 ignore next -- see failedRoute */
    if (from === undefined) return downstream
    const state = stateOf(agent.session)
    const episode = state.active !== undefined && state.primary !== undefined
      && (sameRoute(from, state.primary) || sameRoute(from, state.active.route))
      ? { primary: state.primary, fallbackId: state.active.fallbackId }
      : undefined
    const primary = episode?.primary ?? from
    const failed = failuresIn(agent.session, turn, step)
    failed.add(routeKey(from))

    const skipped: FallbackSkip[] = []
    let to: FallbackRoute | undefined
    // An aborted signal makes each remaining lookup settle promptly; the check after the walk discards the result.
    for (const entry of settings.chain) {
      const key = routeKey(entry)
      const route: FallbackRoute = { provider: entry.provider, model: entry.model }
      if (failed.has(key) || (state.cooldowns[key] ?? 0) > decidedAt) {
        skipped.push({ route, reason: 'cooling' })
        continue
      }
      const verdict = await skipReason(agent, entry, settings, signal)
      if ('reason' in verdict) {
        skipped.push({ route, reason: verdict.reason })
        continue
      }
      to = offeredRoute(entry, verdict.info)
      break
    }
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


  const disposeSessionEvents = ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/start') positions.set(session, { turn: event.data.turn, stepStarted: false })
    else if (event.type === 'step/start') positions.set(session, { turn: event.data.turn, stepStarted: true })
  })

  const disposeAssemble = ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    const assembled = await next()
    const agent = context.agent
    if (agent === undefined) return assembled
    const state = stateOf(agent.session)
    if (state.active === undefined || state.primary === undefined) return assembled
    let serving = state.active.route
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
    return {
      ...assembled,
      variables: { ...assembled.variables, provider: serving.provider, model: serving.model },
    }
  }, { prepend: true })

  const disposeRequest = ctx.on('agent/request', async ({ agent, turn, step }, next): Promise<LlmCallConfig> => {
    const proposed = await next()
    const state = stateOf(agent.session)
    const { active: episode, primary } = state
    if (episode === undefined || primary === undefined) return proposed
    if (!sameRoute(proposed, primary) && !sameRoute(proposed, episode.route)
      && !failedInStep(agent.session, turn, step, proposed)) return proposed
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
    disposeSessionEvents()
    lifetime.abort(new Error('llm-fallback plugin disposed'))
    await Promise.allSettled([...active])
  }, 'llm-fallback: unregister listeners, abort and drain decisions')
}
