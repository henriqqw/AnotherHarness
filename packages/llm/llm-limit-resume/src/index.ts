/**
 * Resume a conversation at the provider-reported reset time after a rate-limit
 * or quota failure. The Host schedule delivers the resume prompt, so the
 * resume survives a restart, appears on the Automation tasks page, and joins archive
 * admission. Mode `ask` (the default) waits for a click on the failure row,
 * `auto` schedules without one, and `off` never schedules.
 * @module @squidharness/squid-llm-limit-resume
 */
import { randomUUID } from 'node:crypto'
import type { Context, Volatile } from '@squidharness/cordis'
import z from '@squidharness/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@squidharness/squid-typert-protocol'
import type { LlmFailure } from '@squidharness/squid-llm'
import type { ScheduleId } from '@squidharness/squid-schedule/client'
import type { Session, SessionId } from '@squidharness/squid-session'
import type {} from '@squidharness/squid-api-session-controller'
import type {} from '@squidharness/squid-session-projection'
import type {} from '@squidharness/squid-settings'
import type {} from '@squidharness/squid-workspace'
import { LimitResumeId } from './brand.ts'
import { isSubagentHeader, limitResumeProjection } from './projection.ts'
import { LIMIT_RESUME_MODES, limitResumeAutomatic, limitResumeEligibility } from './rule.ts'
import type {
  LimitResumeCancelReason,
  LimitResumeCancelRequest,
  LimitResumeCancelResult,
  LimitResumeIneligibleReason,
  LimitResumeMode,
  LimitResumeRecord,
  LimitResumeScheduleRequest,
  LimitResumeScheduleResult,
  LimitResumeSettings,
  LimitResumeTrigger,
  LlmLimitResumeState,
} from './types.ts'

export type * from './types.ts'
export { LimitResumeId } from './brand.ts'
export { applyLimitResume, isSubagentHeader, limitResumeProjection } from './projection.ts'
export { LIMIT_RESUME_MODES, limitResumeAutomatic, limitResumeEligibility } from './rule.ts'
export type { LimitResumeEligibility } from './rule.ts'

declare module '@squidharness/cordis' {
  interface Context {
    /** Resume-at-reset scheduling and its `llmLimitResume` Remote. */
    llmLimitResume: LlmLimitResumeService
  }
}

/** Failure codes that receive a resume unless the Config names others. */
export const DEFAULT_LIMIT_RESUME_CODES: readonly string[] = ['RATE_LIMIT', 'QUOTA', 'ACCOUNT_QUOTA']

/** Delivered at the reset time; written to be safe when a Host restart delivers it twice. */
export const DEFAULT_RESUME_PROMPT = 'The provider limit that stopped the previous turn has reset. '
  + 'Continue the task from where it stopped. Do only the work that is still unfinished; '
  + 'if everything is already done, say so briefly and stop.'

/** Task name the Automation tasks page lists for a resume. */
export const DEFAULT_RESUME_TITLE = 'Resume after provider limit'

/** Longest provider delay that receives a resume unless the Config says otherwise: 24 hours. */
export const DEFAULT_MAX_DELAY_MS = 86_400_000

/** Uncancelled resumes since the latest user message after which `auto` stops, by default. */
export const DEFAULT_MAX_CONSECUTIVE_RESUMES = 3

/** The schedule's longest task title, which `resumeTitle` must respect. */
const MAX_TITLE_LENGTH = 120

/**
 * A reset closer than this is scheduled one second ahead: the schedule
 * requires a strictly future time and reads its own clock after this one.
 */
const MIN_LEAD_MS = 1000

/** Live resume configuration; every field takes effect without a remount. */
export interface Config {
  /** `ask` (default) offers a button on the failure row, `auto` schedules without a click, `off` never schedules. */
  mode: Volatile<LimitResumeMode>
  /** Failure codes that may receive a resume; non-empty, unique, non-empty items. */
  codes: Volatile<string[]>
  /** Message the schedule delivers at the reset time; non-empty after trimming and safe to repeat. */
  resumePrompt: Volatile<string>
  /** Task name on the Automation tasks page; non-empty after trimming, at most 120 characters. */
  resumeTitle: Volatile<string>
  /** Uncancelled resumes since the latest user message after which `auto` stops (default 3). */
  maxConsecutiveResumes: Volatile<number>
  /** Longest provider delay, in milliseconds, that may receive a resume (default 24 hours). */
  maxDelayMs: Volatile<number>
}

/** Plain values a profile may give each Config field. */
export type ConfigInput = { [K in keyof Config]?: Config[K] extends Volatile<infer T> ? T : never }

/** Where a resume's task stands in the schedule catalog. */
type TaskStatus = 'active' | 'inactive' | 'absent'

/**
 * The logged resume of the Session's latest turn while it is not cancelled.
 * @param state - the Session's resume state.
 * @returns the resume the failure row shows as scheduled, or null.
 */
function pendingResume(state: LlmLimitResumeState): LimitResumeRecord | null {
  return state.view.pending === null ? null : state.resume
}

/**
 * The failure an eligible decision read.
 * @param state - the Session's resume state.
 * @returns the provider failure that ended the latest turn.
 */
function recordedFailure(state: LlmLimitResumeState): LlmFailure {
  /* v8 ignore next 3 -- an eligible decision reads `view.failure`, which the same fold sets with `failure` */
  if (state.failure === null) {
    throw new Error('llm-limit-resume: an eligible turn has no recorded failure')
  }
  return state.failure
}

/**
 * Build the Remote refusal for one ineligible turn.
 * @param reason - first rule that refused the turn.
 * @returns the typed Remote error.
 */
function notEligible(reason: LimitResumeIneligibleReason): RemoteError<'limit-resume/not-eligible'> {
  return new RemoteError('limit-resume/not-eligible', `this turn cannot receive a resume (${reason})`, { reason })
}

/** Host service scheduling resumes and backing the `llmLimitResume` Remote. */
export class LlmLimitResumeService extends TypertRemoteService {
  static inject = ['sessions', 'sessionProjections', 'schedule', 'sessionController']

  static Config: z<ConfigInput, Config> = z.object({
    mode: z.union(LIMIT_RESUME_MODES).default('ask').volatile(),
    codes: z.array(z.string().min(1)).min(1).default([...DEFAULT_LIMIT_RESUME_CODES]).volatile(),
    resumePrompt: z.string().pattern(/\S/u).default(DEFAULT_RESUME_PROMPT).volatile(),
    resumeTitle: z.string().pattern(/\S/u).max(MAX_TITLE_LENGTH).default(DEFAULT_RESUME_TITLE).volatile(),
    maxConsecutiveResumes: z.number().step(1).min(1).default(DEFAULT_MAX_CONSECUTIVE_RESUMES).volatile(),
    maxDelayMs: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(DEFAULT_MAX_DELAY_MS).volatile(),
  })

  /** Tail of each Session's operation queue; an entry leaves once its queue drains. */
  private readonly queues = new Map<SessionId, Promise<void>>()

  /**
   * @param ctx - Host context carrying Sessions, projections, the schedule, and the session controller.
   * @param config - schema-resolved live configuration.
   * @throws when `codes` repeats a code.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'llmLimitResume')
    const codes = config.codes.get()
    if (new Set(codes).size !== codes.length) {
      throw new Error('llm-limit-resume: codes must not repeat a code')
    }
    ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
    ctx.sessionProjections.register(limitResumeProjection)
    ctx.on('session/event', (session, event) => {
      if (event.type === 'turn/end' && event.data.reason.kind === 'error') {
        const turn = event.data.turn
        this.background(session, () => this.resumeAutomatically(session, turn))
      } else if (event.type === 'user/message' && event.data.source.kind === 'user') {
        this.background(session, () => this.cancelForUserMessage(session))
      }
    })
    ctx.on('session/created', (session) => {
      this.background(session, () => this.reconcile(session))
    })
    ctx.on('schedule/changed', () => {
      for (const session of ctx.sessions.list()) this.background(session, () => this.reconcile(session))
    })
    // Schedule deletes an archived Session's tasks itself; this listener only
    // records why the resume ended. It enqueues before schedule's delete can
    // run, so the reason precedes any `task-missing` check that delete triggers.
    ctx.on('workspace/session-stop', async ({ sessionId }) => {
      const session = ctx.sessions.get(sessionId)
      if (session === undefined) return
      await this.enqueue(sessionId, () => {
        const resume = pendingResume(this.state(session))
        if (resume !== null) this.logCancel(session, resume, 'archived')
      })
    })
    ctx.effect(() => async () => {
      await Promise.all(this.queues.values())
    }, 'llmLimitResume.drain()')
  }

  /**
   * Schedule a resume for the Session's latest failed turn, as a click on its
   * failure row does. Logs `trigger: 'ask'`.
   * @param request - Session and failed turn.
   * @returns the new resume, or the one already pending for the turn.
   * @throws RemoteError `session/not-found` for an unknown Session, or
   *   `limit-resume/not-eligible` when the turn cannot receive a resume.
   */
  @Remote('schedule')
  async schedule(request: LimitResumeScheduleRequest): Promise<LimitResumeScheduleResult> {
    const session = await this.sessionFor(request.sessionId)
    return this.enqueue(session.id, async () => {
      const state = this.state(session)
      const decision = limitResumeEligibility(state.view, this.settings(), request.turn)
      if (decision.kind === 'pending') return { resumeId: decision.resume.resumeId, at: decision.resume.at }
      if (decision.kind === 'ineligible') throw notEligible(decision.reason)
      return this.createResume(session, state, request.turn, decision.at, 'ask')
    })
  }

  /**
   * Cancel a pending resume, as its Cancel button does: delete the task and
   * log `user-cancel`.
   * @param request - Session and resume.
   * @returns whether a pending resume was cancelled; false when it had
   *   delivered, was cancelled before, or lost its task.
   * @throws RemoteError `session/not-found` for an unknown Session.
   */
  @Remote('cancel')
  async cancel(request: LimitResumeCancelRequest): Promise<LimitResumeCancelResult> {
    const session = await this.sessionFor(request.sessionId)
    return this.enqueue(session.id, async () => {
      const resume = pendingResume(this.state(session))
      if (resume?.resumeId !== request.resumeId) return { cancelled: false }
      const status = await this.taskStatus(session.id, resume.scheduleId)
      if (status === 'active') {
        await this.ctx.schedule.delete({ sessionId: session.id, id: resume.scheduleId })
        this.logCancel(session, resume, 'user-cancel')
        return { cancelled: true }
      }
      if (status === 'absent') this.logCancel(session, resume, 'task-missing')
      return { cancelled: false }
    })
  }

  /** Current live settings the eligibility rule reads. */
  private settings(): LimitResumeSettings {
    return {
      mode: this.config.mode.get(),
      codes: this.config.codes.get(),
      maxDelayMs: this.config.maxDelayMs.get(),
      maxConsecutiveResumes: this.config.maxConsecutiveResumes.get(),
    }
  }

  /** The Session's resume state, folded through the latest committed event. */
  private state(session: Session): LlmLimitResumeState {
    /* v8 ignore next -- the constructor registers the unit before any listener or Remote call runs */
    return this.ctx.sessionProjections.stateOf(session, 'llmLimitResume') ?? limitResumeProjection.init(session.header)
  }

  /**
   * Resolve a Remote request's Session. A loaded subagent Session is returned
   * as it is, so the eligibility rule refuses it with `subagent`.
   * @param sessionId - requested Session.
   * @returns the live Session.
   * @throws the session controller's RemoteError, such as `session/not-found`.
   */
  private async sessionFor(sessionId: SessionId): Promise<Session> {
    const live = this.ctx.sessions.get(sessionId)
    if (live !== undefined && isSubagentHeader(live.header)) return live
    const resolved = await this.ctx.sessionController.resolveAgent(sessionId)
    if ('error' in resolved) throw resolved.error
    return resolved.agent.session
  }

  /**
   * Run one operation after every earlier operation of the same Session, so a
   * cancellation never overtakes the schedule it cancels.
   * @param sessionId - Session whose queue runs the operation.
   * @param operation - work that may append to the Session.
   * @returns the operation's settlement.
   */
  private enqueue<T>(sessionId: SessionId, operation: () => T | Promise<T>): Promise<T> {
    const run = (this.queues.get(sessionId) ?? Promise.resolve()).then(operation)
    const tail = run.then(() => {}, () => {})
    this.queues.set(sessionId, tail)
    void tail.then(() => {
      if (this.queues.get(sessionId) === tail) this.queues.delete(sessionId)
    })
    return run
  }

  /**
   * Queue a listener's operation; it is skipped once the Session is no longer
   * live, and a failure is logged, never thrown into the dispatch.
   * @param session - Session the operation reads and appends to.
   * @param operation - the queued work.
   */
  private background(session: Session, operation: () => Promise<void>): void {
    void this.enqueue(session.id, async () => {
      if (this.ctx.sessions.get(session.id) === session) await operation()
    }).catch((error: unknown) => {
      this.ctx.logger.warn(`llm-limit-resume: Session "${session.id}": ${String(error)}`)
    })
  }

  /**
   * Read where a resume's task stands.
   * @param sessionId - Session the task must belong to.
   * @param scheduleId - the resume's task.
   * @returns `active` until it delivers, `inactive` after, `absent` once deleted.
   */
  private async taskStatus(sessionId: SessionId, scheduleId: ScheduleId): Promise<TaskStatus> {
    const tasks = await this.ctx.schedule.catalog()
    return tasks.find(task => task.id === scheduleId && task.sessionId === sessionId)?.status ?? 'absent'
  }

  /**
   * Create the task, then log the resume. The append follows the create in
   * the same queued operation, outside any `session/event` dispatch.
   * @param session - Session receiving the resume.
   * @param state - resume state the eligibility decision read.
   * @param turn - failed turn.
   * @param at - reset time, Unix epoch ms.
   * @param trigger - the user's choice that scheduled it.
   * @returns the logged resume.
   */
  private async createResume(
    session: Session,
    state: LlmLimitResumeState,
    turn: number,
    at: number,
    trigger: LimitResumeTrigger,
  ): Promise<LimitResumeScheduleResult> {
    const failure = recordedFailure(state)
    const record = await this.ctx.schedule.create(session.id, {
      title: this.config.resumeTitle.get(),
      prompt: this.config.resumePrompt.get(),
      ...at > Date.now() + MIN_LEAD_MS ? { at: new Date(at).toISOString() } : { after_seconds: 1 },
    })
    const resumeId = LimitResumeId(`limit-resume-${randomUUID()}`)
    const scheduledAt = Date.parse(record.scheduledAt)
    session.append('llm/limit-resume-scheduled', {
      resumeId, turn, at: scheduledAt, scheduleId: record.id, trigger, failure,
    })
    return { resumeId, at: scheduledAt }
  }

  /** Schedule an eligible failure without a click when automatic mode allows it. */
  private async resumeAutomatically(session: Session, turn: number): Promise<void> {
    const state = this.state(session)
    const settings = this.settings()
    const decision = limitResumeEligibility(state.view, settings, turn)
    if (decision.kind !== 'eligible' || !limitResumeAutomatic(state.view, settings, turn)) return
    await this.createResume(session, state, turn, decision.at, 'auto')
  }

  /** Delete the task of a resume a user message made moot, unless it already delivered. */
  private async cancelForUserMessage(session: Session): Promise<void> {
    const resume = this.state(session).resume
    if (resume === null || await this.taskStatus(session.id, resume.scheduleId) !== 'active') return
    await this.ctx.schedule.delete({ sessionId: session.id, id: resume.scheduleId })
    this.logCancel(session, resume, 'user-message')
  }

  /** Log `task-missing` for a pending resume whose task is gone while no later turn has started. */
  private async reconcile(session: Session): Promise<void> {
    const resume = pendingResume(this.state(session))
    if (resume === null) return
    const status = await this.taskStatus(session.id, resume.scheduleId)
    if (status === 'absent' && pendingResume(this.state(session)) !== null) {
      this.logCancel(session, resume, 'task-missing')
    }
  }

  /** Append one cancellation. */
  private logCancel(session: Session, resume: LimitResumeRecord, reason: LimitResumeCancelReason): void {
    session.append('llm/limit-resume-cancelled', { resumeId: resume.resumeId, reason })
  }
}

export default LlmLimitResumeService
