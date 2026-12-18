/**
 * The Graph section under the groups (specs/workspace/0007 AC-1): the current
 * branch's history with its upstream's. Commits the upstream has and the
 * branch lacks come first under Incoming; commits only the branch has carry
 * the Outgoing mark. Each commit opens a tab listing its files. The section is
 * collapsed by default and reads nothing until it is opened; reading it never
 * reaches the remote.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ScmCommit, ScmHistory } from '@squidharness/squid-api-source-control/types'
import {
  IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconChevronUpOutlineRegular,
} from '@squidharness/squid-client-ui-primitives'
import type { TranslateNS } from '@squidharness/squid-client-ui-slots'
import type { SessionId } from '@squidharness/squid-session/types'
import { shortCommit } from './diff-address.ts'
import { graphRows, laneCount, type GraphRow } from './graph.ts'
import { graphOpen, useShared } from './view-state.ts'
import type {} from './locales.ts'
import css from './SourceControlBody.module.css'

type T = TranslateNS<'sidebarSourceControl'>

/** Pixel geometry of the lane column. */
const ROW_HEIGHT = 24
const LANE_WIDTH = 12
/** Lane colours cycle through this many CSS variables (`--scm-lane-0` …). */
const LANE_COLOURS = 5

/** Props of the Graph section. */
export interface ScmGraphProps {
  readonly sessionId: SessionId
  readonly history: (sessionId: SessionId, skip: number) => Promise<ScmHistory | undefined>
  /** Changes whenever the history may have changed (a commit, a sync, a checkout); the open section reads again. */
  readonly revision: string
  readonly onOpenCommit: (commit: ScmCommit) => void
  readonly t: T
}

/** The loaded pages, merged. */
interface Loaded {
  readonly commits: readonly ScmCommit[]
  readonly incoming: ReadonlySet<string>
  readonly outgoing: ReadonlySet<string>
  readonly more: boolean
}

/**
 * A date relative to now, in the browser's language.
 * @param iso - an ISO 8601 date.
 * @param now - the current time in milliseconds.
 * @returns text such as "3 days ago".
 */
export function relativeDate(iso: string, now: number): string {
  const seconds = Math.round((Date.parse(iso) - now) / 1000)
  if (!Number.isFinite(seconds)) return iso
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  const steps: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [
    ['year', 31_536_000], ['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3_600], ['minute', 60],
  ]
  for (const [unit, size] of steps) if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit)
  return format.format(seconds, 'second')
}

/** The lane column of one row. */
function Lanes({ row, width }: { readonly row: GraphRow | undefined; readonly width: number }): ReactNode {
  const x = (lane: number): number => LANE_WIDTH / 2 + lane * LANE_WIDTH
  const middle = ROW_HEIGHT / 2
  const stroke = (lane: number): string => `var(--scm-lane-${lane % LANE_COLOURS})`
  return (
    <svg className={css.lanes} width={width * LANE_WIDTH} height={ROW_HEIGHT} aria-hidden="true">
      {row?.above.map((hash, index) => hash === null || row.into.includes(index) ? null : (
        <line key={`pass-${index}`} x1={x(index)} y1={0} x2={x(index)} y2={ROW_HEIGHT} stroke={stroke(index)} />
      ))}
      {row?.into.map(index => (
        <line key={`into-${index}`} x1={x(index)} y1={0} x2={x(row.lane)} y2={middle} stroke={stroke(index)} />
      ))}
      {row?.out.map(index => (
        <line key={`out-${index}`} x1={x(row.lane)} y1={middle} x2={x(index)} y2={ROW_HEIGHT} stroke={stroke(index)} />
      ))}
      {row === undefined
        ? <circle cx={x(0)} cy={middle} r={3.5} className={css.incomingDot} />
        : <circle cx={x(row.lane)} cy={middle} r={3.5} fill={stroke(row.lane)} />}
    </svg>
  )
}

/** One commit's row. */
function CommitRow({ commit, row, width, mark, now, onOpen, t }: {
  readonly commit: ScmCommit
  readonly row: GraphRow | undefined
  readonly width: number
  readonly mark: 'incoming' | 'outgoing' | undefined
  readonly now: number
  readonly onOpen: () => void
  readonly t: T
}): ReactNode {
  const date = relativeDate(commit.date, now)
  const label = t('graph.commitLabel', { subject: commit.subject, author: commit.author, date, commit: shortCommit(commit.hash) })
  return (
    <li className={css.graphItem}>
      <button type="button" className={css.graphRow} data-scm-commit={commit.hash} data-scm-commit-mark={mark}
        aria-label={mark === undefined ? label : `${label}, ${t(`graph.${mark}Mark`)}`} title={commit.subject} onClick={onOpen}>
        <Lanes row={row} width={width} />
        <span className={css.graphSubject}>{commit.subject}</span>
        {commit.refs.map(ref => <span key={ref} className={css.graphRef}>{ref}</span>)}
        {mark === 'outgoing' && <IconChevronUpOutlineRegular className={css.graphMark} aria-label={t('graph.outgoingMark')} />}
        <span className={css.graphMeta}>{`${commit.author} · ${date}`}</span>
      </button>
    </li>
  )
}

/** The Graph section. */
export function ScmGraph({ sessionId, history, revision, onOpenCommit, t }: ScmGraphProps): ReactNode {
  const open = useShared(graphOpen)
  const [loaded, setLoaded] = useState<Loaded | 'loading' | 'failed'>('loading')
  const [loadingMore, setLoadingMore] = useState(false)
  const latest = useRef(0)
  const read = useCallback(async (skip: number, previous: Loaded | undefined): Promise<void> => {
    const request = latest.current + 1
    latest.current = request
    const page = await history(sessionId, skip)
    // Only the newest read draws, so a slow earlier answer never replaces a newer one.
    if (latest.current !== request) return
    if (page === undefined) {
      setLoaded(previous ?? 'failed')
      return
    }
    setLoaded({
      commits: [...previous?.commits ?? [], ...page.commits],
      incoming: new Set(page.incoming),
      outgoing: new Set(page.outgoing),
      more: page.more,
    })
  }, [history, sessionId])
  useEffect(() => {
    if (!open) return
    void read(0, undefined)
  }, [open, revision, read])
  const rows = useMemo(() => {
    if (typeof loaded !== 'object') return []
    return graphRows(loaded.commits.filter(commit => !loaded.incoming.has(commit.hash)))
  }, [loaded])
  const width = laneCount(rows)
  const now = Date.now()
  const loadMore = (): void => {
    if (typeof loaded !== 'object') return
    setLoadingMore(true)
    void read(loaded.commits.length, loaded).finally(() => { setLoadingMore(false) })
  }
  const incoming = typeof loaded === 'object' ? loaded.commits.filter(commit => loaded.incoming.has(commit.hash)) : []
  return (
    <section className={css.graph} data-scm-graph aria-label={t('graph.title')}>
      <button type="button" className={css.graphHeader} aria-expanded={open} data-scm-graph-toggle
        onClick={() => { graphOpen.set(!open) }}>
        {open ? <IconChevronDownOutlineRegular className={css.chevron} /> : <IconChevronRightOutlineRegular className={css.chevron} />}
        {t('graph.title')}
      </button>
      {open && loaded === 'loading' && <p className={css.note}>{t('graph.loading')}</p>}
      {open && loaded === 'failed' && <p className={css.note} data-scm-graph-state="failed">{t('graph.failed')}</p>}
      {open && typeof loaded === 'object' && loaded.commits.length === 0 && (
        <p className={css.note} data-scm-graph-state="empty">{t('graph.empty')}</p>
      )}
      {open && incoming.length > 0 && (
        <>
          <p className={css.graphMarker} data-scm-graph-marker="incoming">{t('graph.incoming', { count: String(incoming.length) })}</p>
          <ul className={css.graphList} aria-label={t('graph.incoming', { count: String(incoming.length) })}>
            {incoming.map(commit => (
              <CommitRow key={commit.hash} commit={commit} row={undefined} width={1} mark="incoming" now={now} t={t}
                onOpen={() => { onOpenCommit(commit) }} />
            ))}
          </ul>
        </>
      )}
      {open && rows.length > 0 && typeof loaded === 'object' && (
        <ul className={css.graphList} aria-label={t('graph.title')}>
          {rows.map(row => (
            <CommitRow key={row.commit.hash} commit={row.commit} row={row} width={width} now={now} t={t}
              mark={loaded.outgoing.has(row.commit.hash) ? 'outgoing' : undefined} onOpen={() => { onOpenCommit(row.commit) }} />
          ))}
        </ul>
      )}
      {open && typeof loaded === 'object' && loaded.more && (
        <button type="button" className={css.secondaryButton} disabled={loadingMore} data-scm-graph-more onClick={loadMore}>
          {t('graph.more')}
        </button>
      )}
    </section>
  )
}
