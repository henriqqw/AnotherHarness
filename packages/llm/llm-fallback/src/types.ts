/**
 * Browser-safe vocabulary of user-configured model fallback: the durable
 * `llm/fallback` event and the `llmFallback` projection view.
 *
 * @module @anotherharness/ah-llm-fallback/types
 */

import type { ReasoningEffortId } from '@anotherharness/ah-llm/brand'
import type { LlmFailure } from '@anotherharness/ah-llm/types'
import type { FallbackId } from './brand.ts'

export type { FallbackId }

declare module '@anotherharness/ah-session/types' {
  interface SessionEventMap {
    /** Durable, non-surface record of one route switch, restore, or exhausted chain, appended before the request it explains. */
    'llm/fallback': LlmFallbackEventData
  }
}

declare module '@anotherharness/ah-session-projection/types' {
  interface SessionProjectionMap {
    /** Active fallback route, the primary it replaces, and when the primary is tried again. */
    llmFallback: LlmFallbackView
  }
}

/** One exact provider/model route, with the reasoning effort sent to it when one was requested. */
export interface FallbackRoute {
  provider: string
  model: string
  reasoningEffort?: ReasoningEffortId
}

/** Why a chain entry was passed over: still limited, not resolvable, too small for the context, or unable to read images. */
export type FallbackSkipReason = 'cooling' | 'unroutable' | 'context-window' | 'image-input'

/** One chain entry passed over by a switch decision. */
export interface FallbackSkip {
  route: FallbackRoute
  reason: FallbackSkipReason
}

/** Phase of one fallback decision. */
export type FallbackPhase = 'switched' | 'restored' | 'exhausted'

/**
 * Durable payload of one fallback decision. `switched` names the failed route
 * in `from` and the retried route in `to`; `exhausted` omits `to`; `restored`
 * leaves `from` for `to`, which equals `primary`, and carries no failure.
 */
export interface LlmFallbackEventData {
  fallbackId: FallbackId
  phase: FallbackPhase
  turn: number
  step: number
  from: FallbackRoute
  to?: FallbackRoute
  primary: FallbackRoute
  failure?: LlmFailure
  /** Epoch milliseconds when `from` may be tried again. */
  cooldownUntil?: number
  /** Chain entries passed over, in chain order. */
  skipped: FallbackSkip[]
}

/** Client view of the `llmFallback` projection. */
export interface LlmFallbackView {
  /** Route serving requests in place of the primary. */
  active?: FallbackRoute
  /** Route the active fallback replaced. */
  primary?: FallbackRoute
  /** Epoch milliseconds when the primary may be tried again. */
  primaryCooldownUntil?: number
}
