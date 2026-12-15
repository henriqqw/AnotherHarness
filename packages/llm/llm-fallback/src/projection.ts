/**
 * The `llmFallback` Session projection: the stored primary, the active
 * fallback episode, and per-route cooldowns folded from `llm/fallback` and
 * explicit `model/selection` events.
 *
 * @module @anotherharness/ah-llm-fallback/projection
 */

import { z } from 'zod'
import { ReasoningEffortId } from '@anotherharness/ah-llm/brand'
import type { ProjectionDefinition } from '@anotherharness/ah-session-projection'
import type { SessionEvent } from '@anotherharness/ah-session'
import { FallbackId } from './brand.ts'
import { routeKey } from './policy.ts'
import type { FallbackRoute, LlmFallbackView } from './types.ts'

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
  /** Cooldown end in epoch milliseconds, keyed by {@link routeKey}. */
  cooldowns: Record<string, number>
}

declare module '@anotherharness/ah-session-projection/types' {
  interface SessionProjectionStateMap {
    /** Fallback episode and route cooldowns of one Session. */
    llmFallback: LlmFallbackState
  }
}

const routeSchema = z.object({
  provider: z.string(),
  model: z.string(),
  reasoningEffort: z.string().transform(ReasoningEffortId).exactOptional(),
}).strict()

const stateSchema = z.object({
  primary: routeSchema.exactOptional(),
  active: z.object({
    route: routeSchema,
    fallbackId: z.string().transform(FallbackId),
    turn: z.number().int().nonnegative(),
  }).strict().exactOptional(),
  cooldowns: z.record(z.string(), z.number()),
}).strict()

const viewSchema = z.object({
  active: routeSchema.exactOptional(),
  primary: routeSchema.exactOptional(),
  primaryCooldownUntil: z.number().exactOptional(),
}).strict()

const EMPTY_VIEW: LlmFallbackView = Object.freeze({})

/** Views keyed by the active episode object, reused while the visible fields stay equal. */
const views = new WeakMap<ActiveFallback, LlmFallbackView>()

/**
 * Derive the composer view, reusing the previous object while the active
 * episode and the primary's cooldown are unchanged.
 * @param state - the current fold state.
 * @returns the wire view.
 */
export function fallbackView(state: LlmFallbackState): LlmFallbackView {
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
 * Fold one committed event into the fallback state.
 * @param state - the state covering all prior events.
 * @param event - the next committed event.
 * @returns the next state, or the same reference for unrelated events.
 */
export function applyFallbackEvent(state: LlmFallbackState, event: SessionEvent): LlmFallbackState {
  // `model/selection` is declared by the session controller, which this Host package does not import.
  if ((event.type as string) === 'model/selection') {
    if (state.primary === undefined && state.active === undefined) return state
    return { cooldowns: state.cooldowns }
  }
  if (event.type !== 'llm/fallback') return state
  const data = event.data
  switch (data.phase) {
    case 'restored':
      return { cooldowns: state.cooldowns }
    case 'switched':
    case 'exhausted': {
      const cooldowns = data.cooldownUntil === undefined
        ? state.cooldowns
        : { ...state.cooldowns, [routeKey(data.from)]: data.cooldownUntil }
      if (data.phase === 'exhausted' || data.to === undefined) return { ...state, cooldowns }
      return {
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
  stateVersion: 1,
  stateSchema,
  init: () => ({ cooldowns: {} }),
  apply: applyFallbackEvent,
  wire: { viewSchema, view: fallbackView },
} satisfies ProjectionDefinition<'llmFallback', LlmFallbackState>
