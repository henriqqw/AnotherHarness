/**
 * The comparison a Source Control row opens, drawn with the review tab's
 * `FileDiff` so both comparisons read the same. The address names the
 * Session, the group's side and the path; the body reads the comparison from
 * the Host, and reads it again whenever the repository's status changes, the
 * window regains focus, or the page refresh command runs. Changes and Staged
 * Changes comparisons carry block and line actions (`DiffSelection.tsx`), and
 * a Merge Changes comparison its conflict actions (`DiffConflicts.tsx`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ScmConflict, ScmDiffResult } from '@squidharness/squid-api-source-control/types'
import type { ChangesDiffState } from '@squidharness/squid-client-ui-deliverables/client'
import { FileDiff } from '@squidharness/squid-client-ui-deliverables/client'
import {
  IconCompareSplitOutlineRegular, IconInspectOutlineRegular, IconNowrapFillRegular, IconWrapFillRegular, PathLabel, Tooltip,
} from '@squidharness/squid-client-ui-primitives'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@squidharness/squid-client-ui-slots'
import { fileAddressFor } from '@squidharness/squid-util-workspace-path'
import { diffSideLabel } from './definition.tsx'
import { parseScmDiffAddress } from './diff-address.ts'
import { useDiffConflicts } from './DiffConflicts.tsx'
import { useDiffSelection } from './DiffSelection.tsx'
import { useGuardedOperation } from './guarded.tsx'
import { absolutePathOf } from './model.ts'
import type { SourceControlInjected } from './remote.ts'
import { statusLine } from './SourceControlBody.tsx'
import type {} from './locales.ts'
import css from './DiffBody.module.css'

/** What the comparison body receives beyond the Host calls: the review copy `FileDiff` speaks. */
export interface DiffBodyInjected extends SourceControlInjected {
  /** Translate bound to the `deliverables` namespace, whose copy `FileDiff` uses. */
  readonly diffT: TranslateNS<'deliverables'>
}

/** The comparison body's composed props. */
export type DiffBodyProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & DiffBodyInjected
  & PropsLocale<'sidebarSourceControl'>

/**
 * The state `FileDiff` draws for a Host answer, or the line this view draws itself.
 * @param result - the Host's answer; undefined when the call failed.
 * @param t - this namespace's translate.
 * @returns the comparison state, or a line for a workspace without a readable repository.
 */
export function diffStateOf(
  result: ScmDiffResult | undefined, t: TranslateNS<'sidebarSourceControl'>,
): { readonly state: ChangesDiffState } | { readonly line: string } {
  if (result === undefined) return { state: 'error' }
  switch (result.kind) {
    case 'text':
    case 'binary':
    case 'oversized':
      return { state: result }
    case 'failed':
      return { state: 'error' }
    default:
      // The remaining answers are the repository states the list view also names.
      return { line: statusLine(result, t) ?? '' }
  }
}

/** One Source Control comparison tab. */
export function DiffBody({ useTabInfo, useSessions, follow, diff, conflicts, operate, diffT, t }: DiffBodyProps): ReactNode {
  const { tab } = useTabInfo()
  const { signal, navigation } = tab
  const coordinates = useMemo(() => parseScmDiffAddress(navigation.address), [navigation.address])
  const sessionId = coordinates?.sessionId
  const cwd = useSessions(sessions => sessionId === undefined ? undefined : sessions.byId[sessionId]?.cwd)
  const [result, setResult] = useState<ReturnType<typeof diffStateOf> | 'loading'>('loading')
  const [split, setSplit] = useState(true)
  const [wrap, setWrap] = useState(false)
  // Paths are relative to the repository root, which may lie above the Session's working directory.
  const [root, setRoot] = useState<string | undefined>()
  const [trusted, setTrusted] = useState(false)
  // The path's Merge Changes entry code, while it is in Merge Changes.
  const [conflict, setConflict] = useState<ScmConflict | undefined>()
  const latest = useRef(0)
  const path = coordinates?.path
  const side = coordinates?.side
  const origPath = coordinates?.origPath
  const commit = coordinates?.commit
  const load = useCallback(() => {
    if (sessionId === undefined || path === undefined || side === undefined) return
    const request = latest.current + 1
    latest.current = request
    const named = { ...origPath === undefined ? {} : { origPath }, ...commit === undefined ? {} : { commit } }
    void diff(sessionId, { path, side, ...named }).then((next) => {
      // Only the newest read draws, so a slow earlier answer never replaces a newer one.
      if (!signal.aborted && latest.current === request) setResult(diffStateOf(next, t))
    })
  }, [diff, sessionId, path, side, origPath, commit, signal, t])
  // A status change is the Host's signal that a side may differ; the first snapshot also performs the first read.
  useEffect(() => {
    if (sessionId === undefined) return
    const controller = new AbortController()
    void (async () => {
      for await (const snapshot of follow(sessionId, AbortSignal.any([controller.signal, signal]))) {
        if (snapshot.kind === 'repository') {
          setRoot(snapshot.root)
          setTrusted(snapshot.trusted)
          setConflict(snapshot.groups.merge.find(entry => entry.path === path)?.conflict)
        }
        load()
      }
    })().catch(() => { /* the supervised stream reports its own terminal failure */ })
    load()
    return () => { controller.abort() }
  }, [follow, sessionId, signal, load, path])
  useEffect(() => tab.actions.bindCommands({ refresh: load }), [tab.actions, load])
  useEffect(() => {
    globalThis.addEventListener('focus', load)
    return () => { globalThis.removeEventListener('focus', load) }
  }, [load])

  const shown = result !== 'loading' && 'state' in result && typeof result.state === 'object' && result.state.kind === 'text'
    ? result.state
    : undefined
  const guarded = useGuardedOperation({
    sessionId, operate, trusted, repoName: root?.replaceAll('\\', '/').replace(/\/$/, '').split('/').at(-1) ?? '', reload: load, t,
  })
  const selection = useDiffSelection({ coordinates, diff: shown, guarded, t })
  const conflictPanel = useDiffConflicts({ sessionId, coordinates, conflict, revision: result, conflicts, guarded, t })

  if (coordinates === undefined) return <p className={css.line} data-scm-diff-state="invalid">{t('diff.invalid')}</p>
  const display = coordinates.origPath === undefined ? coordinates.path : `${coordinates.origPath} → ${coordinates.path}`
  const openable = root !== undefined && cwd !== undefined && side !== 'index' && side !== 'commit' && result !== 'loading' && 'state' in result
    && typeof result.state === 'object' && (result.state.kind !== 'text' || result.state.after)
  return (
    <div className={css.root} data-scm-diff={coordinates.side}>
      <div className={css.header}>
        <span className={css.title} title={display}><PathLabel path={display} /></span>
        <span className={css.side}>{diffSideLabel(coordinates, t)}</span>
        <span className={css.tools}>
          <Tooltip label={t(split ? 'diff.unified' : 'diff.split')} side="bottom" delayMs={500}>
            <button type="button" className={css.tool} aria-pressed={split} aria-label={t('diff.split')} data-scm-diff-tool="split"
              onClick={() => { setSplit(value => !value) }}>
              <IconCompareSplitOutlineRegular />
            </button>
          </Tooltip>
          <Tooltip label={t('diff.wrap')} side="bottom" delayMs={500}>
            <button type="button" className={css.tool} aria-pressed={wrap} aria-label={t('diff.wrap')} data-scm-diff-tool="wrap"
              onClick={() => { setWrap(value => !value) }}>
              {wrap ? <IconNowrapFillRegular /> : <IconWrapFillRegular />}
            </button>
          </Tooltip>
          {openable && sessionId !== undefined && <Tooltip label={t('diff.openFile')} side="bottom" delayMs={500}>
            <button type="button" className={css.tool} aria-label={t('diff.openFile')} data-scm-diff-tool="open-file"
              onClick={() => { tab.actions.openResource(fileAddressFor(sessionId, cwd, absolutePathOf(root, coordinates.path))) }}>
              <IconInspectOutlineRegular />
            </button>
          </Tooltip>}
        </span>
      </div>
      {result !== 'loading' && 'line' in result
        ? <p className={css.line} data-scm-diff-state="unavailable">{result.line}</p>
        : <>
          {guarded.chrome}
          {conflictPanel}
          {selection.chrome}
          <FileDiff state={result === 'loading' ? 'loading' : result.state} split={split} wrap={wrap} t={diffT} retry={load}
            selection={selection.layer} />
        </>}
    </div>
  )
}
