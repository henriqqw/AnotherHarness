/**
 * Conflict actions of a Merge Changes comparison (specs/workspace/0007 AC-6),
 * as VS Code offers them above each conflict: Accept Current, Accept Incoming
 * and Accept Both rewrite one region of the working file; once no markers
 * remain, Mark as Resolved stages the file. A file one side deleted offers
 * Keep File and Delete File instead. Every action is a guarded operation.
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ScmConflict, ScmConflictChoice, ScmConflictRead, ScmConflictRegion } from '@squidharness/squid-api-source-control/types'
import { Button } from '@squidharness/squid-client-ui-primitives'
import type { TranslateNS } from '@squidharness/squid-client-ui-slots'
import type { SessionId } from '@squidharness/squid-session/types'
import type { ScmDiffCoordinates } from './diff-address.ts'
import type { GuardedOperation } from './guarded.tsx'
import type { SourceControlInjected } from './remote.ts'
import { ConfirmDialog } from './ScmDialogs.tsx'
import type {} from './locales.ts'
import css from './DiffBody.module.css'

type T = TranslateNS<'sidebarSourceControl'>

/** The copy of each choice: the button and its accessible name. */
const CHOICES = [
  { choice: 'current', label: 'conflict.acceptCurrent', at: 'conflict.acceptCurrentAt' },
  { choice: 'incoming', label: 'conflict.acceptIncoming', at: 'conflict.acceptIncomingAt' },
  { choice: 'both', label: 'conflict.acceptBoth', at: 'conflict.acceptBothAt' },
] as const satisfies readonly { choice: ScmConflictChoice; label: string; at: string }[]

/** What the conflict panel needs from its comparison tab. */
export interface DiffConflictsInput {
  readonly sessionId: SessionId | undefined
  readonly coordinates: ScmDiffCoordinates | undefined
  /** The path's Merge Changes entry code; undefined when the path is no longer in Merge Changes. */
  readonly conflict: ScmConflict | undefined
  /** Changes whenever the comparison is read again, so the regions are read with it. */
  readonly revision: unknown
  readonly conflicts: SourceControlInjected['conflicts']
  readonly guarded: GuardedOperation
  readonly t: T
}

/**
 * One conflict region with its sides and choices.
 * @param props - the region, its index, the starter and the copy.
 * @returns the card.
 */
function ConflictCard({ region, index, busy, onChoose, t }: {
  readonly region: ScmConflictRegion
  readonly index: number
  readonly busy: boolean
  readonly onChoose: (choice: ScmConflictChoice) => void
  readonly t: T
}): ReactNode {
  const number = String(index + 1)
  const title = t('conflict.region', { index: number, start: String(region.start), end: String(region.end) })
  return (
    <section className={css.conflict} aria-label={title} data-scm-conflict={index}>
      <div className={css.conflictHead}>
        <span className={css.conflictTitle}>{title}</span>
        {CHOICES.map(({ choice, label, at }) => (
          <button key={choice} type="button" className={css.blockAction} disabled={busy} data-scm-conflict-choice={choice}
            aria-label={t(at, { index: number })} onClick={() => { onChoose(choice) }}>{t(label)}</button>
        ))}
      </div>
      <div className={css.conflictSides}>
        <div className={css.conflictSide} data-scm-conflict-side="current">
          <div className={css.conflictLabel}>
            {region.currentLabel === '' ? t('conflict.currentPlain') : t('conflict.current', { label: region.currentLabel })}
          </div>
          <pre className={css.conflictText}>{region.current.join('\n')}</pre>
        </div>
        <div className={css.conflictSide} data-scm-conflict-side="incoming">
          <div className={css.conflictLabel}>
            {region.incomingLabel === '' ? t('conflict.incomingPlain') : t('conflict.incoming', { label: region.incomingLabel })}
          </div>
          <pre className={css.conflictText}>{region.incoming.join('\n')}</pre>
        </div>
      </div>
    </section>
  )
}

/**
 * The conflict panel of a Merge Changes comparison.
 * @param input - the comparison, its Merge Changes entry, the Host read and the guarded operation.
 * @returns the panel, or nothing outside Merge Changes.
 */
export function useDiffConflicts({ sessionId, coordinates, conflict, revision, conflicts, guarded, t }: DiffConflictsInput): ReactNode {
  const [read, setRead] = useState<ScmConflictRead | 'failed' | undefined>()
  const [deleting, setDeleting] = useState(false)
  const latest = useRef(0)
  const path = coordinates?.path
  const active = coordinates?.side === 'merge' && conflict !== undefined
  useEffect(() => {
    if (!active || sessionId === undefined || path === undefined) return
    const request = latest.current + 1
    latest.current = request
    void conflicts(sessionId, path).then((next) => {
      if (latest.current === request) setRead(next ?? 'failed')
    })
  }, [active, sessionId, path, conflicts, revision])
  if (!active || path === undefined) return null
  const { busy, run } = guarded
  const file = path.split('/').at(-1) ?? path
  if (conflict.includes('D')) {
    return (
      <div className={css.conflictPanel} data-scm-conflicts="deleted">
        <p className={css.conflictNote}>{t('conflict.deleted')}</p>
        <Button size="sm" disabled={busy} data-scm-resolve="keep"
          onClick={() => { void run({ kind: 'markResolved', targets: [{ path }] }, true) }}>{t('conflict.keep')}</Button>
        <Button size="sm" disabled={busy} data-scm-resolve="delete" onClick={() => { setDeleting(true) }}>{t('conflict.delete')}</Button>
        {deleting && (
          <ConfirmDialog danger t={t} title={t('conflict.deleteTitle', { file })} description={t('conflict.deleteDescription')}
            confirmLabel={t('conflict.delete')} onCancel={() => { setDeleting(false) }} onConfirm={() => {
              setDeleting(false)
              void run({ kind: 'markResolved', targets: [{ path, remove: true }] }, true)
            }} />
        )}
      </div>
    )
  }
  if (read === undefined) return null
  if (read === 'failed') return <p className={css.selectionNote} role="alert">{t('conflict.failed')}</p>
  const regions = read.kind === 'conflicts' ? read.regions : []
  if (regions.length > 0) {
    return (
      <div className={css.conflictList} role="group" aria-label={t('conflict.list')} data-scm-conflicts="regions">
        {regions.map((region, index) => (
          <ConflictCard key={`${index}:${region.start}`} region={region} index={index} busy={busy} t={t} onChoose={(choice) => {
            void run({ kind: 'resolveConflict', resolution: { path, index, choice, shown: region } }, true)
          }} />
        ))}
      </div>
    )
  }
  return (
    <div className={css.conflictPanel} data-scm-conflicts="none">
      <p className={css.conflictNote}>{t('conflict.none')}</p>
      <Button size="sm" variant="primary" disabled={busy} data-scm-resolve="mark"
        onClick={() => { void run({ kind: 'markResolved', targets: [{ path }] }, true) }}>{t('conflict.markResolved')}</Button>
    </div>
  )
}
