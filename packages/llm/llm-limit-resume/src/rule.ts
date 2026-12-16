/**
 * The eligibility rule the Host plugin, its Remote, and the Client failure
 * row share: pure functions over the projection view and the live settings.
 * @module @squidharness/squid-llm-limit-resume/rule
 */
import type {
  LimitResumeIneligibleReason,
  LimitResumeMode,
  LimitResumePendingView,
  LimitResumeSettings,
  LlmLimitResumeView,
} from './types.ts'

/** Every resume mode, in the order a settings control presents them. */
export const LIMIT_RESUME_MODES = ['off', 'ask', 'auto'] as const satisfies readonly LimitResumeMode[]

/** Whether one turn can receive a resume now. */
export type LimitResumeEligibility =
  /** The turn may receive a resume delivering at `at` (Unix epoch ms). */
  | { readonly kind: 'eligible'; readonly at: number }
  /** The turn already has an uncancelled resume. */
  | { readonly kind: 'pending'; readonly resume: LimitResumePendingView }
  /** The turn cannot receive a resume, for the first reason that applies. */
  | { readonly kind: 'ineligible'; readonly reason: LimitResumeIneligibleReason }

/**
 * Decide whether `turn` can receive a resume. A turn with an uncancelled
 * resume reports it in every mode, so that resume stays visible and
 * cancellable after the mode changes.
 * @param view - the Session's `llmLimitResume` view.
 * @param settings - live plugin settings.
 * @param turn - failed turn the caller asks about.
 * @returns the pending resume, the delivery time of a new one, or why none is possible.
 */
export function limitResumeEligibility(
  view: LlmLimitResumeView,
  settings: LimitResumeSettings,
  turn: number,
): LimitResumeEligibility {
  if (!view.topLevel) return { kind: 'ineligible', reason: 'subagent' }
  if (turn !== view.latestTurn) return { kind: 'ineligible', reason: 'not-latest' }
  if (view.pending !== null) return { kind: 'pending', resume: view.pending }
  if (settings.mode === 'off') return { kind: 'ineligible', reason: 'off' }
  const failure = view.failure
  if (failure === null || !settings.codes.includes(failure.code)) return { kind: 'ineligible', reason: 'code' }
  if (failure.delayMs === undefined) return { kind: 'ineligible', reason: 'no-reset-time' }
  if (failure.delayMs > settings.maxDelayMs) return { kind: 'ineligible', reason: 'too-far' }
  return { kind: 'eligible', at: failure.time + failure.delayMs }
}

/**
 * Whether automatic mode schedules an eligible `turn` without a click: the
 * mode is `auto`, fewer than `maxConsecutiveResumes` uncancelled resumes were
 * logged since the latest user message, and the turn has never had a resume.
 * @param view - the Session's `llmLimitResume` view.
 * @param settings - live plugin settings.
 * @param turn - eligible failed turn.
 * @returns true when the Host schedules the turn by itself.
 */
export function limitResumeAutomatic(view: LlmLimitResumeView, settings: LimitResumeSettings, turn: number): boolean {
  return settings.mode === 'auto'
    && view.consecutive < settings.maxConsecutiveResumes
    && view.resumedTurn !== turn
}
