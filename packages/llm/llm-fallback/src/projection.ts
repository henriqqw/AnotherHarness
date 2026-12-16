/**
 * The `llmFallback` Session projection: the stored primary, the active
 * fallback episode, the serving combo entry, and per-route cooldowns folded
 * from `llm/fallback`, `llm/combo`, and explicit `model/selection` events.
 *
 * @module @squidharness/squid-llm-fallback/projection
 */

import { z } from 'zod'
import { ReasoningEffortId } from '@squidharness/squid-llm/brand'
import type { ProjectionDefinition } from '@squidharness/squid-session-projection'
import type { SessionEvent } from '@squidharness/squid-session'
import { ComboId, FallbackId } from './brand.ts'
import { routeKey } from './policy.ts'
import type { ComboView, FallbackRoute, FallbackSkip, LlmComboEventData, LlmFallbackView } from './types.ts'

/** The episode that currently replaces the primary route. */
export interface ActiveFallback {
  /** Route serving requests in place of the primary. */
  route: FallbackRoute
  /** Episode identity minted by its first `switched` event. */
  fallbackId: FallbackId
  /** Turn of the latest switch; only a later turn may restore the primary. */
  turn: number
}

/** Host fold state of the `llmFallback` projection. */
export interface LlmFallbackState {
  /** Route the active episode replaced; absent outside an episode. */
  primary?: FallbackRoute
  /** Active episode; absent outside an episode. */
  active?: ActiveFallback
  /** Combo serving the Session since its last `llm/combo` event; absent after a selection. */
  combo?: ComboView
  /** Cooldown end in epoch milliseconds, keyed by {@link routeKey}. */
  cooldowns: Record<string, number>
}

declare module '@squidharness/squid-session-projection/types' {
  interface SessionProjectionStateMap {
    /** Fallback episode, serving combo entry, and route cooldowns of one Session. */
    llmFallback: LlmFallbackState
  }
}

const routeSchema = z.object({
  provider: z.string(),
  model: z.string(),
  reasoningEffort: z.string().transform(ReasoningEffortId).exactOptional(),
}).strict()

const comboSchema = z.object({
  id: z.string().transform(ComboId),
  route: routeSchema.exactOptional(),
  returnAt: z.number().exactOptional(),
}).strict()

const stateSchema = z.object({
  primary: routeSchema.exactOptional(),
  active: z.object({
    route: routeSchema,
    fallbackId: z.string().transform(FallbackId),
    turn: z.number().int().nonnegative(),
  }).strict().exactOptional(),
  combo: comboSchema.exactOptional(),
  cooldowns: z.record(z.string(), z.number()),
}).strict()

const viewSchema = z.object({
  active: routeSchema.exactOptional(),
  primary: routeSchema.exactOptional(),
  primaryCooldownUntil: z.number().exactOptional(),
  combo: comboSchema.exactOptional(),
}).strict()

const EMPTY_VIEW: LlmFallbackView = Object.freeze({})

/** Views keyed by the active episode object, reused while the visible fields stay equal. */
const views = new WeakMap<ActiveFallback, LlmFallbackView>()

/** Views keyed by the combo object, reused while the episode view they extend is the same. */
const comboViews = new WeakMap<ComboView, { base: LlmFallbackView; view: LlmFallbackView }>()

function episodeView(state: LlmFallbackState): LlmFallbackView {
  const { active, primary } = state
  if (active === undefined || primary === undefined) return EMPTY_VIEW
  const primaryCooldownUntil = state.cooldowns[routeKey(primary)]
  const cached = views.get(active)
  if (cached !== undefined && cached.primaryCooldownUntil === primaryCooldownUntil) return cached
  const view: LlmFallbackView = {
    active: active.route,
    primary,
    ...primaryCooldownUntil === undefined ? {} : { primaryCooldownUntil },
  }
  views.set(active, view)
  return view
}

/**
 * Derive the composer view, reusing the previous object while the active
 * episode, the primary's cooldown, and the serving combo are unchanged.
 * @param state - the current fold state.
 * @returns the wire view.
 */
export function fallbackView(state: LlmFallbackState): LlmFallbackView {
  const base = episodeView(state)
  const combo = state.combo
  if (combo === undefined) return base
  const cached = comboViews.get(combo)
  if (cached?.base === base) return cached.view
  const view: LlmFallbackView = { ...base, combo }
  comboViews.set(combo, { base, view })
  return view
}

/** The earliest known cooldown end among the passed-over entries that were cooling. */
function earliestReturn(skipped: readonly FallbackSkip[], cooldowns: Record<string, number>): number | undefined {
  let earliest: number | undefined
  for (const skip of skipped) {
    if (skip.reason !== 'cooling') continue
    const until = cooldowns[routeKey(skip.route)]
    if (until !== undefined && (earliest === undefined || until < earliest)) earliest = until
  }
  return earliest
}

function applyComboEvent(state: LlmFallbackState, data: LlmComboEventData): LlmFallbackState {
  const cooldowns = data.from === undefined || data.cooldownUntil === undefined
    ? state.cooldowns
    : { ...state.cooldowns, [routeKey(data.from)]: data.cooldownUntil }
  const returnAt = earliestReturn(data.skipped, cooldowns)
  const route = data.phase === 'exhausted'
    ? state.combo?.id === data.comboId ? state.combo.route : undefined
    : data.to
  const combo: ComboView = {
    id: data.comboId,
    ...route === undefined ? {} : { route },
    ...returnAt === undefined ? {} : { returnAt },
  }
  return { ...state, combo, cooldowns }
}

/**
 * Fold one committed event into the fallback state.
 * @param state - the state covering all prior events.
 * @param event - the next committed event.
 * @returns the next state, or the same reference for unrelated events.
 */
export function applyFallbackEvent(state: LlmFallbackState, event: SessionEvent): LlmFallbackState {
  // `model/selection` is declared by the session controller, which this Host package does not import.
  if ((event.type as string) === 'model/selection') {
    if (state.primary === undefined && state.active === undefined && state.combo === undefined) return state
    return { cooldowns: state.cooldowns }
  }
  if (event.type === 'llm/combo') return applyComboEvent(state, event.data)
  if (event.type !== 'llm/fallback') return state
  const data = event.data
  switch (data.phase) {
    case 'restored': {
      const { primary: _primary, active: _active, ...rest } = state
      return rest
    }
    case 'switched':
    case 'exhausted': {
      const cooldowns = data.cooldownUntil === undefined
        ? state.cooldowns
        : { ...state.cooldowns, [routeKey(data.from)]: data.cooldownUntil }
      if (data.phase === 'exhausted' || data.to === undefined) return { ...state, cooldowns }
      return {
        ...state,
        primary: data.primary,
        active: { route: data.to, fallbackId: data.fallbackId, turn: data.turn },
        cooldowns,
      }
    }
  }
}

/** Registration of the `llmFallback` projection. */
export const llmFallbackProjection = {
  key: 'llmFallback',
  stateVersion: 2,
  stateSchema,
  init: () => ({ cooldowns: {} }),
  apply: applyFallbackEvent,
  wire: { viewSchema, view: fallbackView },
} satisfies ProjectionDefinition<'llmFallback', LlmFallbackState>
