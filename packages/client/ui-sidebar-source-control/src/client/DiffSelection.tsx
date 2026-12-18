/**
 * Block and line actions of a Source Control comparison (specs/workspace/0007
 * AC-3 to AC-5). A hunk header offers Stage Block and Discard Block in
 * Changes, Unstage Block in Staged Changes; each changed line can be picked
 * (Shift extends the pick within a hunk), and a bar acts on the picked lines.
 * Discard asks first, and stage and discard ask for trust when the repository
 * has none, as their whole-file forms do. After an action the comparison reads
 * again; a comparison that changed meanwhile is read again and says so.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ScmSelectionAction, ScmSelectionRequest } from '@squidharness/squid-api-source-control/types'
import type { DiffSelectionLayer } from '@squidharness/squid-client-ui-deliverables/client'
import { Button } from '@squidharness/squid-client-ui-primitives'
import type { TranslateNS } from '@squidharness/squid-client-ui-slots'
import type { SessionId } from '@squidharness/squid-session/types'
import type { ScmDiffCoordinates } from './diff-address.ts'
import type { SourceControlInjected } from './remote.ts'
import { ConfirmDialog, TrustDialog } from './ScmDialogs.tsx'
import {
  changedBetween, changedLines, pickCount, selectionActions, selectionRequest, type LinePicks, type ScmTextDiff,
} from './selection.ts'
import type {} from './locales.ts'
import css from './DiffBody.module.css'

type T = TranslateNS<'sidebarSourceControl'>

/** The copy of each action: the block button, its accessible name, and the bar button. */
const COPY = {
  stage: { block: 'selection.stageBlock', blockAt: 'selection.stageBlockAt', lines: 'selection.stageLines' },
  unstage: { block: 'selection.unstageBlock', blockAt: 'selection.unstageBlockAt', lines: 'selection.unstageLines' },
  discard: { block: 'selection.discardBlock', blockAt: 'selection.discardBlockAt', lines: 'selection.discardLines' },
} as const

/** What the selection needs from its comparison tab. */
export interface DiffSelectionInput {
  readonly sessionId: SessionId | undefined
  readonly coordinates: ScmDiffCoordinates | undefined
  /** The comparison shown, when it is text. */
  readonly diff: ScmTextDiff | undefined
  /** Whether the repository is trusted, from the latest snapshot. */
  readonly trusted: boolean
  /** The repository folder's name, for the trust question. */
  readonly repoName: string
  readonly operate: SourceControlInjected['operate']
  /** Read the comparison again. */
  readonly reload: () => void
  readonly t: T
}

/** What the comparison tab draws for the selection. */
export interface DiffSelection {
  /** The layer `FileDiff` draws; undefined when the comparison offers no action. */
  readonly layer: DiffSelectionLayer | undefined
  /** The picked-lines bar, the last action's failure, and any open dialog. */
  readonly chrome: ReactNode
}

/** A dialog waiting on the user. */
type Pending =
  | { readonly kind: 'discard'; readonly request: ScmSelectionRequest }
  | { readonly kind: 'trust'; readonly request: ScmSelectionRequest }

/**
 * The selection state and actions of one comparison tab.
 * @param input - the comparison, the repository's trust, and the Host call.
 * @returns the layer for `FileDiff` and the chrome around it.
 */
export function useDiffSelection(input: DiffSelectionInput): DiffSelection {
  const { sessionId, coordinates, diff, trusted, repoName, operate, reload, t } = input
  const [picks, setPicks] = useState<LinePicks>(new Map())
  const [pending, setPending] = useState<Pending | undefined>()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | undefined>()
  const anchor = useRef<{ hunk: number; line: number } | undefined>(undefined)
  // A new read is a new comparison: picks named its old lines.
  useEffect(() => {
    setPicks(new Map())
    anchor.current = undefined
  }, [diff])
  const actions = useMemo(() => coordinates === undefined || diff === undefined
    ? []
    : selectionActions(coordinates.side, diff, coordinates.origPath !== undefined), [coordinates, diff])
  const indexes = useMemo(() => diff?.hunks.map(changedLines) ?? [], [diff])

  const execute = useCallback(async (request: ScmSelectionRequest) => {
    if (sessionId === undefined) return
    setBusy(true)
    setNote(undefined)
    const result = await operate(sessionId, { kind: 'applySelection', request })
    setBusy(false)
    if (!result.ok && result.code === 'scm/untrusted') {
      setPending({ kind: 'trust', request })
      return
    }
    if (!result.ok) setNote(result.code === 'scm/patch-failed' ? t('selection.stale') : t('selection.failed', { message: result.message }))
    setPicks(new Map())
    reload()
  }, [sessionId, operate, reload, t])
  const start = useCallback((request: ScmSelectionRequest) => {
    if (request.action === 'discard') setPending({ kind: 'discard', request })
    else if (request.action === 'stage' && !trusted) setPending({ kind: 'trust', request })
    else void execute(request)
  }, [trusted, execute])

  const layer = useMemo((): DiffSelectionLayer | undefined => {
    if (diff === undefined || coordinates === undefined || actions.length === 0) return undefined
    const indexOf = (hunk: number, side: 'old' | 'new', no: number) => indexes[hunk]?.get(`${side}:${no}`)
    return {
      hunkActions: hunk => actions.map((action) => {
        const line = String(diff.hunks[hunk]?.newStart ?? 0)
        return <button key={action} type="button" className={css.blockAction} disabled={busy} data-scm-block={`${action}:${hunk}`}
          aria-label={t(COPY[action].blockAt, { line })}
          onClick={() => { start(selectionRequest(coordinates, diff, action, hunk)) }}>{t(COPY[action].block)}</button>
      }),
      picked: (hunk, side, no) => {
        const index = indexOf(hunk, side, no)
        return index !== undefined && picks.get(hunk)?.has(index) === true
      },
      onPick: (hunk, side, no, extend) => {
        const index = indexOf(hunk, side, no)
        const shown = diff.hunks[hunk]
        if (index === undefined || shown === undefined) return
        const from = anchor.current
        setPicks((current) => {
          const next = new Map(current)
          const lines = new Set(next.get(hunk))
          if (extend && from?.hunk === hunk) for (const at of changedBetween(shown, from.line, index)) lines.add(at)
          else if (lines.has(index)) lines.delete(index)
          else lines.add(index)
          if (lines.size === 0) next.delete(hunk)
          else next.set(hunk, lines)
          return next
        })
        anchor.current = { hunk, line: index }
      },
      pickLabel: (side, no) => t(side === 'old' ? 'selection.pickRemoved' : 'selection.pickAdded', { line: String(no) }),
    }
  }, [diff, coordinates, actions, indexes, picks, busy, start, t])

  const count = pickCount(picks)
  const file = coordinates?.path.split('/').at(-1) ?? ''
  const chrome = (
    <>
      {layer !== undefined && diff !== undefined && coordinates !== undefined && count > 0 && (
        <div className={css.selectionBar} role="toolbar" aria-label={t('selection.toolbar')} data-scm-selection-bar>
          <span className={css.selectionCount}>{count === 1 ? t('selection.countOne') : t('selection.count', { count: String(count) })}</span>
          {actions.map((action: ScmSelectionAction) => (
            <Button key={action} size="sm" disabled={busy} data-scm-lines={action}
              onClick={() => { start(selectionRequest(coordinates, diff, action, picks)) }}>{t(COPY[action].lines)}</Button>
          ))}
          <Button size="sm" variant="ghost" data-scm-lines="clear" onClick={() => {
            setPicks(new Map())
            anchor.current = undefined
          }}>{t('selection.clear')}</Button>
        </div>
      )}
      {note !== undefined && <p className={css.selectionNote} role="alert" data-scm-selection-note>{note}</p>}
      {pending?.kind === 'discard' && (
        <ConfirmDialog danger t={t} title={t('selection.discardTitle', { file })} description={t('selection.discardDescription')}
          confirmLabel={t('discard.confirm')} onCancel={() => { setPending(undefined) }} onConfirm={() => {
            setPending(trusted ? undefined : { kind: 'trust', request: pending.request })
            if (trusted) void execute(pending.request)
          }} />
      )}
      {pending?.kind === 'trust' && sessionId !== undefined && (
        <TrustDialog name={repoName} t={t} onCancel={() => { setPending(undefined) }} onTrust={() => {
          const { request } = pending
          setPending(undefined)
          void operate(sessionId, { kind: 'trust' }).then((result) => {
            if (result.ok) void execute(request)
            else setNote(t('selection.failed', { message: result.message }))
          })
        }} />
      )}
    </>
  )
  return { layer, chrome }
}
