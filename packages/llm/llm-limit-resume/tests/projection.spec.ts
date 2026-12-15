import { describe, expect, it } from 'vitest'
import { ProviderRequestId } from '@anotherharness/ah-llm'
import { ScheduleId } from '@anotherharness/ah-schedule'
import type { SessionEvent, SessionHeader } from '@anotherharness/ah-session'
import { applyLimitResume, LimitResumeId, limitResumeProjection } from '../src/index.ts'
import type { LlmLimitResumeState } from '../src/index.ts'
import { NOW, RATE_LIMIT } from './harness.ts'

/** A committed event as the fold reads it: type, data, and Host time. */
function event(type: string, data: unknown, time = NOW): SessionEvent {
  return { type, data, time } as unknown as SessionEvent
}

/** Fold events from a top-level Session's initial state. */
function fold(...events: SessionEvent[]): LlmLimitResumeState {
  return events.reduce(applyLimitResume, limitResumeProjection.init({} as SessionHeader))
}

const failed = (turn: number, error = RATE_LIMIT) => [
  event('turn/start', { turn }),
  event('turn/end', { turn, reason: { kind: 'error', error } }),
]

const scheduled = (resumeId: string, turn: number) => event('llm/limit-resume-scheduled', {
  resumeId: LimitResumeId(resumeId), turn, at: NOW + 90_000, scheduleId: ScheduleId(`task-${resumeId}`), trigger: 'auto', failure: RATE_LIMIT,
})

describe('llmLimitResume projection', () => {
  it.each([0, -1, Number.POSITIVE_INFINITY, Number.NaN])('records no delay for a provider delay of %s', (delay) => {
    const state = fold(...failed(1, { ...RATE_LIMIT, providerRetryAfterMs: delay }))
    expect(state.view.failure).toEqual({ turn: 1, time: NOW, code: 'RATE_LIMIT' })
  })

  it('ignores a failure that ends a turn other than the latest', () => {
    const state = fold(event('turn/start', { turn: 2 }))
    expect(applyLimitResume(state, event('turn/end', { turn: 1, reason: { kind: 'error', error: RATE_LIMIT } }))).toBe(state)
  })

  it('keeps the pending resume when a resume for an earlier turn is logged after a later turn started', () => {
    const state = fold(...failed(1), event('turn/start', { turn: 2 }), scheduled('late', 1))
    expect(state.view).toMatchObject({ latestTurn: 2, pending: null, resumedTurn: 1, consecutive: 1 })
    expect(state.resume).toEqual({ resumeId: 'late', turn: 1, scheduleId: 'task-late' })
  })

  it('ignores a cancellation of a resume it does not hold, reusing the view', () => {
    const state = fold(...failed(1), scheduled('held', 1))
    const next = applyLimitResume(state, event('llm/limit-resume-cancelled', { resumeId: 'other', reason: 'task-missing' }))
    expect(next.resume).toBe(state.resume)
    expect(next.view).toBe(state.view)
  })

  it('returns the same state for unrelated events, non-user messages, and a user message with no resumes', () => {
    const state = fold(...failed(1), scheduled('kept', 1))
    expect(applyLimitResume(state, event('assistant/message', {}))).toBe(state)
    expect(applyLimitResume(state, event('user/message', { source: { kind: 'schedule' } }))).toBe(state)
    const quiet = fold(...failed(1))
    expect(applyLimitResume(quiet, event('user/message', { source: { kind: 'user' } }))).toBe(quiet)
  })

  it('publishes the view over the wire, and its state survives a cache round trip', () => {
    const state = fold(...failed(1, { ...RATE_LIMIT, requestId: ProviderRequestId('req-1') }), scheduled('cached', 1))
    expect(limitResumeProjection.wire.view(state)).toBe(state.view)
    expect(limitResumeProjection.stateSchema.parse(JSON.parse(JSON.stringify(state)))).toEqual(state)
    expect(() => limitResumeProjection.wire.viewSchema.parse({ ...state.view, extra: true })).toThrow()
  })
})
