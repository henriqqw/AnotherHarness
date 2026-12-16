/**
 * The `llmLimitResume` Session projection: a pure fold over `turn/start`,
 * `turn/end`, user messages, and the two resume events. The Host reads its
 * state; the Client reads its view.
 * @module @squidharness/squid-llm-limit-resume/projection
 */
import { z as zod } from 'zod'
import type { ZodType } from 'zod'
import { ProviderRequestId } from '@squidharness/squid-llm'
import type { LlmFailure } from '@squidharness/squid-llm'
import { ScheduleId } from '@squidharness/squid-schedule'
import type { SessionEvent, SessionHeader } from '@squidharness/squid-session'
import type { ProjectionDefinition } from '@squidharness/squid-session-projection'
import { LimitResumeId } from './brand.ts'
import type {
  LimitResumeFailureView,
  LimitResumePendingView,
  LimitResumeRecord,
  LlmLimitResumeState,
  LlmLimitResumeView,
} from './types.ts'

const failureSchema: ZodType<LlmFailure> = zod.object({
  message: zod.string(),
  code: zod.string(),
  status: zod.number().exactOptional(),
  providerRetryAfterMs: zod.number().exactOptional(),
  requestId: zod.string().transform(ProviderRequestId).exactOptional(),
  offloadImages: zod.number().exactOptional(),
})

const resumeIdSchema = zod.string().min(1).transform(LimitResumeId)
const turnSchema = zod.number().int().nonnegative()

const viewSchema: ZodType<LlmLimitResumeView> = zod.object({
  topLevel: zod.boolean(),
  latestTurn: turnSchema,
  failure: zod.object({
    turn: turnSchema,
    time: zod.number(),
    code: zod.string(),
    delayMs: zod.number().positive().exactOptional(),
  }).nullable(),
  pending: zod.object({ resumeId: resumeIdSchema, turn: turnSchema, at: zod.number() }).nullable(),
  resumedTurn: turnSchema,
  consecutive: turnSchema,
}).strict()

const stateSchema: ZodType<LlmLimitResumeState> = zod.object({
  failure: failureSchema.nullable(),
  resume: zod.object({
    resumeId: resumeIdSchema,
    turn: turnSchema,
    scheduleId: zod.string().min(1).transform(ScheduleId),
  }).nullable(),
  recent: zod.array(resumeIdSchema),
  view: viewSchema,
}).strict()

/**
 * Whether a Session belongs to subagent routing, which never receives a resume.
 * @param header - immutable Session metadata.
 * @returns true for a subagent origin or a positive delegation depth.
 */
export function isSubagentHeader(header: Pick<SessionHeader, 'origin' | 'delegationDepth'>): boolean {
  return header.origin === 'subagent' || (header.delegationDepth ?? 0) > 0
}

/**
 * Replace the view only when one of its fields changed, so the live drive
 * publishes nothing for an internal-only change.
 * @param state - state whose view is the comparison base.
 * @param change - fields of the next view.
 * @returns the previous view, or a new one carrying the change.
 */
function nextView(state: LlmLimitResumeState, change: Partial<LlmLimitResumeView>): LlmLimitResumeView {
  const view = state.view
  const changed = (Object.keys(change) as Array<keyof LlmLimitResumeView>).some(key => change[key] !== view[key])
  return changed ? { ...view, ...change } : view
}

/**
 * Read the failure facts the eligibility rule needs.
 * @param turn - turn the failure ended.
 * @param time - `turn/end` time on the Host clock.
 * @param failure - the recorded provider failure.
 * @returns the view's failure, with the delay only when it is positive and finite.
 */
function failureView(turn: number, time: number, failure: LlmFailure): LimitResumeFailureView {
  const delay = failure.providerRetryAfterMs
  return {
    turn,
    time,
    code: failure.code,
    ...typeof delay === 'number' && Number.isFinite(delay) && delay > 0 ? { delayMs: delay } : {},
  }
}

/**
 * Fold one committed event into the resume state.
 * @param state - state covering every earlier event.
 * @param event - next committed event.
 * @returns the next state; the same reference for an unrelated event.
 */
export function applyLimitResume(state: LlmLimitResumeState, event: SessionEvent): LlmLimitResumeState {
  switch (event.type) {
    case 'turn/start':
      return {
        ...state,
        failure: null,
        view: nextView(state, { latestTurn: event.data.turn, failure: null, pending: null }),
      }
    case 'turn/end': {
      const { turn, reason } = event.data
      if (reason.kind !== 'error' || turn !== state.view.latestTurn) return state
      return {
        ...state,
        failure: reason.error,
        view: nextView(state, { failure: failureView(turn, event.time, reason.error) }),
      }
    }
    case 'llm/limit-resume-scheduled': {
      const { resumeId, turn, at, scheduleId } = event.data
      const resume: LimitResumeRecord = { resumeId, turn, scheduleId }
      const recent = [...state.recent, resumeId]
      const pending: LimitResumePendingView | null = turn === state.view.latestTurn
        ? { resumeId, turn, at }
        : state.view.pending
      return {
        ...state,
        resume,
        recent,
        view: nextView(state, { pending, resumedTurn: turn, consecutive: recent.length }),
      }
    }
    case 'llm/limit-resume-cancelled': {
      const { resumeId } = event.data
      const recent = state.recent.filter(id => id !== resumeId)
      return {
        ...state,
        resume: state.resume?.resumeId === resumeId ? null : state.resume,
        recent,
        view: nextView(state, {
          pending: state.view.pending?.resumeId === resumeId ? null : state.view.pending,
          consecutive: recent.length,
        }),
      }
    }
    case 'user/message':
      if (event.data.source.kind !== 'user' || state.recent.length === 0) return state
      return { ...state, recent: [], view: nextView(state, { consecutive: 0 }) }
    default:
      return state
  }
}

/** Session projection of provider-limit failures and their resumes. */
export const limitResumeProjection = {
  key: 'llmLimitResume',
  stateVersion: 1,
  stateSchema,
  init: (header: SessionHeader): LlmLimitResumeState => ({
    failure: null,
    resume: null,
    recent: [],
    view: {
      topLevel: !isSubagentHeader(header),
      latestTurn: 0,
      failure: null,
      pending: null,
      resumedTurn: 0,
      consecutive: 0,
    },
  }),
  apply: applyLimitResume,
  wire: { viewSchema, view: state => state.view },
} satisfies ProjectionDefinition<'llmLimitResume', LlmLimitResumeState>
