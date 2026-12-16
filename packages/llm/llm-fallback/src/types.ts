/**
 * Browser-safe vocabulary of user-configured model fallback and named model
 * combos: the durable `llm/fallback` and `llm/combo` events and the
 * `llmFallback` projection view.
 *
 * @module @squidharness/squid-llm-fallback/types
 */

import type { ReasoningEffortId } from '@squidharness/squid-llm/brand'
import type { LlmFailure } from '@squidharness/squid-llm/types'
import type { ComboId, FallbackId } from './brand.ts'

export type { ComboId, FallbackId }

declare module '@squidharness/squid-session/types' {
  interface SessionEventMap {
    /** Durable, non-surface record of one route switch, restore, or exhausted chain, appended before the request it explains. */
    'llm/fallback': LlmFallbackEventData
    /** Durable, non-surface record of one combo routing decision, appended before the request it explains. */
    'llm/combo': LlmComboEventData
  }
}

declare module '@squidharness/squid-session-projection/types' {
  interface SessionProjectionMap {
    /** Active fallback route, the primary it replaces, when the primary is tried again, and the serving combo entry. */
    llmFallback: LlmFallbackView
  }
}

/** One exact provider/model route, with the reasoning effort sent to it when one was requested. */
export interface FallbackRoute {
  provider: string
  model: string
  reasoningEffort?: ReasoningEffortId
}

/** Why a chain or combo entry was passed over: still limited, not resolvable, too small for the context, or unable to read images. */
export type FallbackSkipReason = 'cooling' | 'unroutable' | 'context-window' | 'image-input'

/** One chain or combo entry passed over by a decision. */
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

/** Phase of one combo decision. */
export type ComboPhase = 'routed' | 'switched' | 'exhausted'

/**
 * Durable payload of one combo decision.
 *
 * - `routed`: a request goes to `to`, which differs from the previous serving
 *   entry `from`; `from` is absent on the first routing after a selection,
 *   and the event carries no failure.
 * - `switched`: the serving entry `from` failed and the same step retries on
 *   `to`, with the effort actually requested; `failure` and `cooldownUntil`
 *   describe `from`.
 * - `exhausted`: no entry is eligible. After a failure it carries `from`,
 *   `failure`, and `cooldownUntil`; written while a request is prepared, it
 *   carries none of them.
 */
export interface LlmComboEventData {
  comboId: ComboId
  phase: ComboPhase
  turn: number
  step: number
  from?: FallbackRoute
  to?: FallbackRoute
  failure?: LlmFailure
  /** Epoch milliseconds when `from` may be tried again. */
  cooldownUntil?: number
  /** Entries passed over before `to`, or every entry for `exhausted`, in entry order. */
  skipped: FallbackSkip[]
}

/** Client view of the combo serving one Session. */
export interface ComboView {
  /** Combo named by the Session's selection. */
  id: ComboId
  /** Entry serving the combo's requests; absent before the first routing. */
  route?: FallbackRoute
  /** Epoch milliseconds when the earliest cooling entry passed over by the latest decision may be tried again. */
  returnAt?: number
}

/** Client view of the `llmFallback` projection. */
export interface LlmFallbackView {
  /** Route serving requests in place of the primary. */
  active?: FallbackRoute
  /** Route the active fallback replaced. */
  primary?: FallbackRoute
  /** Epoch milliseconds when the primary may be tried again. */
  primaryCooldownUntil?: number
  /** Combo serving the Session, when its selection names one. */
  combo?: ComboView
}
