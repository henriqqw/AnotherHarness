/**
 * The fan-out strip under the composer of every Session in a fan-out group,
 * and the compare view it opens: the members' final replies side by side
 * with model name, status, duration and token usage (spec session/0004).
 */
import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import type { ReactNode } from 'react'
import { Button, compactTokenCount, Modal, StateDot } from '@squidharness/squid-client-ui-primitives'
import type { ObservableSnapshot } from '@squidharness/squid-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { SessionId } from '@squidharness/squid-session/types'
import { groupOf, PENDING_RESULT, type FanOutGroup, type FanOutMember, type FanOutMemberResult } from './fan-out.ts'
import css from './FanOut.module.css'

/** Remembered groups, watched results, and the actions the strip and view use. */
export interface FanOutDockInjected {
  hooks: {
    fanOutGroups: ObservableSnapshot<readonly FanOutGroup[]>
    fanOutResults: ObservableSnapshot<Readonly<Record<SessionId, FanOutMemberResult>>>
  }
  /**
   * Keep a group's member Sessions open and their results current while the compare view shows.
   * @param group - the group to watch.
   * @returns the call that stops watching.
   */
  watchGroup: (group: FanOutGroup) => () => void
  /** @param sessionId - a member to open as a tab. */
  openSession: (sessionId: SessionId) => void
}

/** The entry's composed props. */
export type FanOutDockProps = PropsRuntime<'conversation.composer.dock'> & InjectFace<FanOutDockInjected> & PropsLocale<'conversation'>

type Translate = FanOutDockProps['t']

/** The result a member shows: a member whose setup failed never ran the prompt; otherwise its Session's events decide. */
function resultOf(member: FanOutMember, results: Readonly<Record<SessionId, FanOutMemberResult>>): FanOutMemberResult {
  if (member.failure !== undefined) return { status: 'failed', reply: '', error: member.failure.message }
  return member.sessionId === undefined ? PENDING_RESULT : results[member.sessionId] ?? PENDING_RESULT
}

function durationText(ms: number, t: Translate): string {
  const seconds = Math.max(1, Math.round(ms / 1000))
  return seconds < 60
    ? t('fanout.seconds', { count: String(seconds) })
    : t('fanout.minutes', { minutes: String(Math.floor(seconds / 60)), seconds: String(seconds % 60) })
}

function tokensText(count: number, t: Translate): string {
  const compact = compactTokenCount(count)
  return t(UNIT[compact.unit], { value: compact.value })
}

const UNIT = { units: 'fanout.tokens.units', thousands: 'fanout.tokens.thousands', millions: 'fanout.tokens.millions' } as const
const DOT = { pending: 'idle', running: 'ongoing', done: 'done', failed: 'error' } as const
const STATUS = {
  pending: 'fanout.status.pending', running: 'fanout.status.running', done: 'fanout.status.done', failed: 'fanout.status.failed',
} as const

/** One member's column in the compare view. */
function MemberColumn({ member, result, current, openSession, t }: {
  member: FanOutMember
  result: FanOutMemberResult
  current: boolean
  openSession: (sessionId: SessionId) => void
  t: Translate
}): ReactNode {
  const sessionId = member.sessionId
  return (
    <section className={css.column} data-fan-out-member={member.label} data-fan-out-status={result.status}
      aria-current={current || undefined}>
      <header className={css.columnHead}>
        <StateDot state={DOT[result.status]} />
        <span className={css.model} title={`${member.model.provider}/${member.model.model}`}>{member.label}</span>
        <span className={css.statusText}>{t(STATUS[result.status])}</span>
      </header>
      <dl className={css.facts}>
        <dt>{t('fanout.duration')}</dt>
        <dd data-fan-out-duration>{result.durationMs === undefined ? '—' : durationText(result.durationMs, t)}</dd>
        <dt>{t('fanout.usage')}</dt>
        <dd data-fan-out-usage>{result.usage === undefined
          ? '—'
          : t('fanout.tokens', { input: tokensText(result.usage.input, t), output: tokensText(result.usage.output, t) })}</dd>
      </dl>
      {result.error !== undefined && <p className={css.error} role="alert">{result.error}</p>}
      <div className={css.reply} data-fan-out-reply>{result.reply === '' ? <span className={css.empty}>{t('fanout.noReply')}</span> : result.reply}</div>
      {sessionId !== undefined && !current && (
        <Button size="sm" variant="ghost" onClick={() => { openSession(sessionId) }}>{t('fanout.openMember')}</Button>
      )}
    </section>
  )
}

/** The compare view of one group while it is open. */
function CompareView({ group, sessionId, useFanOutResults, watchGroup, openSession, onClose, t }: {
  group: FanOutGroup
  sessionId: SessionId
  onClose: () => void
} & Pick<FanOutDockProps, 'useFanOutResults' | 'watchGroup' | 'openSession' | 't'>): ReactNode {
  const results = useFanOutResults(value => value)
  useEffect(() => watchGroup(group), [group, watchGroup])
  return (
    <Modal open onClose={onClose} title={t('fanout.compareTitle')} closeLabel={t('fanout.close')} className={clsx(css.compare)}>
      <blockquote className={css.prompt}>{group.prompt}</blockquote>
      <div className={css.columns} style={{ gridTemplateColumns: `repeat(${group.members.length}, minmax(0, 1fr))` }} data-fan-out-compare>
        {group.members.map((member, at) => (
          <MemberColumn key={at} member={member} result={resultOf(member, results)} current={member.sessionId === sessionId}
            openSession={(id) => { onClose(); openSession(id) }} t={t} />
        ))}
      </div>
    </Modal>
  )
}

/**
 * Render the strip for a Session in a fan-out group; nothing otherwise.
 * @param props - the Session seat, remembered groups, watched results, and copy.
 * @returns the strip and, while open, the compare view.
 */
export function FanOutDock({ sessionId, useFanOutGroups, useFanOutResults, watchGroup, openSession, t }: FanOutDockProps): ReactNode {
  const groups = useFanOutGroups(value => value)
  const group = useMemo(() => groupOf(groups, sessionId), [groups, sessionId])
  const [open, setOpen] = useState(false)
  if (group === undefined) return null
  const sent = group.members.filter(member => member.sessionId !== undefined).length
  return (
    <>
      <button type="button" className={css.strip} data-fan-out-strip onClick={() => { setOpen(true) }}>
        <span className={css.stripGlyph} aria-hidden>{'⇶'}</span>
        <span>{t('fanout.strip', { sent: String(sent), total: String(group.members.length) })}</span>
        <span className={css.stripAction}>{t('fanout.compare')}</span>
      </button>
      {open && <CompareView group={group} sessionId={sessionId} useFanOutResults={useFanOutResults} watchGroup={watchGroup}
        openSession={openSession} onClose={() => { setOpen(false) }} t={t} />}
    </>
  )
}
