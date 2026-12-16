/**
 * Browser-safe contracts of `squid-llm-limit-resume`: the two Session events,
 * the `llmLimitResume` projection, the Remote shapes, and the settings the
 * shared eligibility rule reads.
 * @module @squidharness/squid-llm-limit-resume/types
 */
import type { LlmFailure } from '@squidharness/squid-llm/types'
import type { ScheduleId } from '@squidharness/squid-schedule/client'
import type { SessionId } from '@squidharness/squid-session/types'
import type { LimitResumeId } from './brand.ts'

export type { LimitResumeId }

declare module '@squidharness/squid-session/types' {
  interface SessionEventMap {
    /** Durable, non-surface record of one resume scheduled for a provider-reported reset time. */
    'llm/limit-resume-scheduled': LimitResumeScheduledEventData
    /** Durable, non-surface record that one scheduled resume no longer delivers. */
    'llm/limit-resume-cancelled': LimitResumeCancelledEventData
  }
}

declare module '@squidharness/squid-session-projection/types' {
  interface SessionProjectionStateMap {
    /** Latest turn's provider-limit failure and the resume logged for it. */
    llmLimitResume: LlmLimitResumeState
  }

  interface SessionProjectionMap {
    /** What the failure row needs to offer, show, or cancel a resume. */
    llmLimitResume: LlmLimitResumeView
  }
}

declare module '@squidharness/squid-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The requested turn cannot receive a resume. */
    'limit-resume/not-eligible': { readonly reason: LimitResumeIneligibleReason }
  }
}

/** When the plugin resumes: never, after a click on the failure row, or without a click. */
export type LimitResumeMode = 'off' | 'ask' | 'auto'

/** The user's choice that scheduled a resume: a click, or enabling automatic mode. */
export type LimitResumeTrigger = 'ask' | 'auto'

/** Why a resume stopped before it delivered. */
export type LimitResumeCancelReason = 'user-message' | 'user-cancel' | 'archived' | 'task-missing'

/** Why a turn cannot receive a resume. */
export type LimitResumeIneligibleReason = 'off' | 'subagent' | 'not-latest' | 'code' | 'no-reset-time' | 'too-far'

/** Durable payload logged after the schedule task of one resume exists. */
export interface LimitResumeScheduledEventData {
  /** Identity the resume's cancellation repeats. */
  resumeId: LimitResumeId
  /** Failed turn the resume continues. */
  turn: number
  /** Unix epoch ms at which the schedule task delivers, on the Host clock. */
  at: number
  /** Schedule task that delivers the resume prompt. */
  scheduleId: ScheduleId
  /** Choice that scheduled the resume. */
  trigger: LimitResumeTrigger
  /** Provider failure that ended the turn, as `turn/end` recorded it. */
  failure: LlmFailure
}

/** Durable payload logged when a resume will not deliver. */
export interface LimitResumeCancelledEventData {
  /** Resume that no longer delivers. */
  resumeId: LimitResumeId
  /** What cancelled it. */
  reason: LimitResumeCancelReason
}

/** Live settings the eligibility rule reads; the Host Config supplies them. */
export interface LimitResumeSettings {
  /** When resumes are scheduled. */
  readonly mode: LimitResumeMode
  /** Failure codes that may receive a resume. */
  readonly codes: readonly string[]
  /** Longest provider delay, in milliseconds, that may receive a resume. */
  readonly maxDelayMs: number
  /** Uncancelled resumes, counted since the latest user message, after which automatic mode stops. */
  readonly maxConsecutiveResumes: number
}

/** The latest turn's failure as the eligibility rule reads it. */
export interface LimitResumeFailureView {
  /** Turn that ended with the failure. */
  readonly turn: number
  /** Unix epoch ms of the `turn/end` event, on the Host clock. */
  readonly time: number
  /** Stable provider failure code. */
  readonly code: string
  /** Provider-reported delay in milliseconds; present only when positive and finite. */
  readonly delayMs?: number
}

/** A resume logged for the latest turn and not cancelled. */
export interface LimitResumePendingView {
  /** Identity to pass to the Remote `cancel`. */
  readonly resumeId: LimitResumeId
  /** Failed turn the resume continues. */
  readonly turn: number
  /** Unix epoch ms at which the resume delivers, on the Host clock. */
  readonly at: number
}

/** Client view of the `llmLimitResume` projection. */
export interface LlmLimitResumeView {
  /** False for a subagent Session, which never receives a resume. */
  readonly topLevel: boolean
  /** Latest turn started in the Session; 0 before the first turn. */
  readonly latestTurn: number
  /** The latest turn's failure; null unless that turn ended with an error. */
  readonly failure: LimitResumeFailureView | null
  /** The latest turn's uncancelled resume; null when none was logged for it. */
  readonly pending: LimitResumePendingView | null
  /** Latest turn that received a resume, cancelled or not; 0 when none did. */
  readonly resumedTurn: number
  /** Uncancelled resumes logged since the latest user-sourced message. */
  readonly consecutive: number
}

/** One logged resume the Host may still have to cancel. */
export interface LimitResumeRecord {
  /** Resume identity. */
  readonly resumeId: LimitResumeId
  /** Failed turn the resume continues. */
  readonly turn: number
  /** Schedule task that delivers the resume prompt. */
  readonly scheduleId: ScheduleId
}

/** Host state of the `llmLimitResume` projection. */
export interface LlmLimitResumeState {
  /** Provider failure that ended the latest turn; null unless that turn ended with an error. */
  readonly failure: LlmFailure | null
  /** Latest logged resume until it is cancelled, whether or not it has delivered. */
  readonly resume: LimitResumeRecord | null
  /** Uncancelled resumes logged since the latest user-sourced message, oldest first. */
  readonly recent: readonly LimitResumeId[]
  /** Client view; the same reference until its content changes. */
  readonly view: LlmLimitResumeView
}

/** Remote request scheduling a resume for one failed turn. */
export interface LimitResumeScheduleRequest {
  /** Session whose latest turn failed. */
  readonly sessionId: SessionId
  /** Failed turn, which must be the Session's latest. */
  readonly turn: number
}

/** The scheduled resume, or the one already pending for the turn. */
export interface LimitResumeScheduleResult {
  /** Identity to pass to `cancel`. */
  readonly resumeId: LimitResumeId
  /** Unix epoch ms at which the resume delivers, on the Host clock. */
  readonly at: number
}

/** Remote request cancelling one resume. */
export interface LimitResumeCancelRequest {
  /** Session the resume belongs to. */
  readonly sessionId: SessionId
  /** Resume to cancel. */
  readonly resumeId: LimitResumeId
}

/** Whether the cancel stopped a pending resume. */
export interface LimitResumeCancelResult {
  /** False when the resume had already delivered, been cancelled, or lost its task. */
  readonly cancelled: boolean
}
