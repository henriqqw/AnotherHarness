/** Failure-row resume button, and the scheduled resume with its Cancel. */
import { useEffect, useState } from 'react'
import { Button } from '@squidharness/squid-client-ui-primitives'
import type { ObservableSnapshot } from '@squidharness/squid-client-store'
import type { ConfigFormSnapshot } from '@squidharness/squid-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import { limitResumeAutomatic, limitResumeEligibility } from '@squidharness/squid-llm-limit-resume/client'
import type { LimitResumeEligibility, LimitResumeId, LlmLimitResumeView } from '@squidharness/squid-llm-limit-resume/client'
import type { LimitResumeConfig } from './mode-preference.ts'
import css from './ResumeAction.module.css'

/**
 * How long a row waits for the Host to schedule an automatic resume before it
 * offers the click: after a Host restart or a switch to `auto`, the Host
 * schedules nothing for a failure it already saw.
 */
export const AUTO_GRACE_MS = 2000

/** Accepted settings and the Remote calls supplied by the plugin for one Session. */
export interface ResumeActionInjected {
  hooks: {
    limits: ObservableSnapshot<ConfigFormSnapshot<LimitResumeConfig>>
  }
  /** Schedule a resume for the failed turn, as the `schedule` Remote method does. */
  schedule(turn: number): Promise<unknown>
  /** Cancel a pending resume, as the `cancel` Remote method does. */
  cancel(resumeId: LimitResumeId): Promise<unknown>
}

type Face = InjectFace<ResumeActionInjected> & PropsLocale<'llmLimits'>

/** The row's own request state; a failure stays until the next request. */
type Work = 'idle' | 'busy' | 'schedule-failed' | 'cancel-failed'

/**
 * Whether a wait that started has lasted the automatic grace period.
 * @param waiting - the row is waiting for the Host to schedule automatically.
 * @returns true once the grace period elapsed while waiting.
 */
function useGraceElapsed(waiting: boolean): boolean {
  const [elapsed, setElapsed] = useState(false)
  useEffect(() => {
    if (!waiting) return undefined
    const timer = setTimeout(() => { setElapsed(true) }, AUTO_GRACE_MS)
    return () => { clearTimeout(timer) }
  }, [waiting])
  return elapsed
}

/**
 * Apply the Host's rule to one failure row.
 * @param view - the Session's resume view, once projected.
 * @param settings - the accepted settings, once the form is ready.
 * @param turn - the row's turn.
 * @param latest - whether the row's turn is the Session's latest.
 * @returns the decision and whether the Host is expected to schedule it alone; undefined while unknown.
 */
function decide(
  view: LlmLimitResumeView | undefined, settings: LimitResumeConfig | undefined, turn: number, latest: boolean,
): { decision: LimitResumeEligibility; waiting: boolean } | undefined {
  if (!latest || view === undefined || settings === undefined) return undefined
  const decision = limitResumeEligibility(view, settings, turn)
  return { decision, waiting: decision.kind === 'eligible' && limitResumeAutomatic(view, settings, turn) }
}

/**
 * Render the resume action for the latest failed turn: a button that
 * schedules it, or the scheduled time with Cancel. Applies the rule the Host
 * applies, so the button appears exactly when the Host would accept it.
 * @param props - the failure row, the Session's resume view, settings, Remote calls, and copy.
 * @returns the action, or nothing when the turn cannot receive a resume.
 */
export function ResumeAction({
  node, latest, formatTime, useProjection, useLimits, schedule, cancel, t,
}: PropsRuntime<'conversation.chat.turn-error-actions'> & Face) {
  const view = useProjection('llmLimitResume')
  const settings = useLimits(snapshot => snapshot.status === 'ready' ? snapshot.value : undefined)
  const [work, setWork] = useState<Work>('idle')
  const state = decide(view, settings, node.turn, latest)
  const decision = state?.decision
  const waiting = state?.waiting === true
  const graceElapsed = useGraceElapsed(waiting)
  const run = (request: () => Promise<unknown>, failure: Work): void => {
    setWork('busy')
    request().then(() => { setWork('idle') }, () => { setWork(failure) })
  }

  if (decision?.kind === 'pending') {
    const { resumeId, at } = decision.resume
    return <span className={css.action}>
      <span className={css.status}>{t('scheduledFor', { time: formatTime(at) })}</span>
      <Button size="sm" disabled={work === 'busy'} onClick={() => { run(() => cancel(resumeId), 'cancel-failed') }}>
        {t('cancel')}
      </Button>
      {work === 'cancel-failed' ? <span className={css.error} role="alert">{t('cancelFailed')}</span> : null}
    </span>
  }
  if (decision?.kind !== 'eligible' || (waiting && !graceElapsed)) return null
  return <span className={css.action}>
    <Button size="sm" variant="outline" disabled={work === 'busy'}
      onClick={() => { run(() => schedule(node.turn), 'schedule-failed') }}>
      {t('resumeAt', { time: formatTime(decision.at) })}
    </Button>
    {work === 'schedule-failed' ? <span className={css.error} role="alert">{t('scheduleFailed')}</span> : null}
  </span>
}
