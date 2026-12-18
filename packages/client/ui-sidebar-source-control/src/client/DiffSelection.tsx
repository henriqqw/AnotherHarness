/**
 * Block and line actions of a Source Control comparison (specs/workspace/0007
 * AC-3 to AC-5). A hunk header offers Stage Block and Discard Block in
 * Changes, Unstage Block in Staged Changes; each changed line can be picked
 * (Shift extends the pick within a hunk), and a bar acts on the picked lines.
 * Discard asks first; trust, failures and the re-read come from the tab's
 * guarded operation, as their whole-file forms do in the list view.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ScmSelectionAction, ScmSelectionRequest } from '@squidharness/squid-api-source-control/types'
import type { DiffSelectionLayer } from '@squidharness/squid-client-ui-deliverables/client'
import { Button } from '@squidharness/squid-client-ui-primitives'
import type { TranslateNS } from '@squidharness/squid-client-ui-slots'
import type { ScmDiffCoordinates } from './diff-address.ts'
import type { GuardedOperation } from './guarded.tsx'
import { ConfirmDialog } from './ScmDialogs.tsx'
import {
  changedBetween, changedLines, pickCount, selectionActions, selectionRequest, type LinePicks, type ScmTextDiff,
} from './selection.ts'
import type {} from './locales.ts'
import css from './DiffBody.module.css'

/** The copy of each action: the block button, its accessible name, and the bar button. */
const COPY = {
  stage: { block: 'selection.stageBlock', blockAt: 'selection.stageBlockAt', lines: 'selection.stageLines' },
  unstage: { block: 'selection.unstageBlock', blockAt: 'selection.unstageBlockAt', lines: 'selection.unstageLines' },
  discard: { block: 'selection.discardBlock', blockAt: 'selection.discardBlockAt', lines: 'selection.discardLines' },
} as const

/** What the selection needs from its comparison tab. */
export interface DiffSelectionInput {
  readonly coordinates: ScmDiffCoordinates | undefined
  /** The comparison shown, when it is text. */
  readonly diff: ScmTextDiff | undefined
  /** The tab's guarded operation. */
  readonly guarded: GuardedOperation
  readonly t: TranslateNS<'sidebarSourceControl'>
}

/** What the comparison tab draws for the selection. */
export interface DiffSelection {
  /** The layer `FileDiff` draws; undefined when the comparison offers no action. */
  readonly layer: DiffSelectionLayer | undefined
  /** The picked-lines bar and the discard question, when open. */
  readonly chrome: ReactNode
}

/**
 * The selection state and actions of one comparison tab.
 * @param input - the comparison, the guarded operation and the copy.
 * @returns the layer for `FileDiff` and the chrome around it.
 */
export function useDiffSelection({ coordinates, diff, guarded, t }: DiffSelectionInput): DiffSelection {
  const [picks, setPicks] = useState<LinePicks>(new Map())
  const [discarding, setDiscarding] = useState<ScmSelectionRequest | undefined>()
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
  const { busy, run } = guarded

  const layer = useMemo((): DiffSelectionLayer | undefined => {
    if (diff === undefined || coordinates === undefined || actions.length === 0) return undefined
    const start = (request: ScmSelectionRequest): void => {
      if (request.action === 'discard') setDiscarding(request)
      else void run({ kind: 'applySelection', request }, request.action === 'stage')
    }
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
  }, [diff, coordinates, actions, indexes, picks, busy, run, t])

  const count = pickCount(picks)
  const file = coordinates?.path.split('/').at(-1) ?? ''
  const clear = (): void => {
    setPicks(new Map())
    anchor.current = undefined
  }
  const chrome = (
    <>
      {layer !== undefined && diff !== undefined && coordinates !== undefined && count > 0 && (
        <div className={css.selectionBar} role="toolbar" aria-label={t('selection.toolbar')} data-scm-selection-bar>
          <span className={css.selectionCount}>{count === 1 ? t('selection.countOne') : t('selection.count', { count: String(count) })}</span>
          {actions.map((action: ScmSelectionAction) => (
            <Button key={action} size="sm" disabled={busy} data-scm-lines={action} onClick={() => {
              const request = selectionRequest(coordinates, diff, action, picks)
              if (action === 'discard') setDiscarding(request)
              else void run({ kind: 'applySelection', request }, action === 'stage').then((ok) => { if (ok) clear() })
            }}>{t(COPY[action].lines)}</Button>
          ))}
          <Button size="sm" variant="ghost" data-scm-lines="clear" onClick={clear}>{t('selection.clear')}</Button>
        </div>
      )}
      {discarding !== undefined && (
        <ConfirmDialog danger t={t} title={t('selection.discardTitle', { file })} description={t('selection.discardDescription')}
          confirmLabel={t('discard.confirm')} onCancel={() => { setDiscarding(undefined) }} onConfirm={() => {
            const request = discarding
            setDiscarding(undefined)
            void run({ kind: 'applySelection', request }, true).then((ok) => { if (ok) clear() })
          }} />
      )}
    </>
  )
  return { layer, chrome }
}
