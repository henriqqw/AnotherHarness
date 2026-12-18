/**
 * The Source Control view's body: the Session workspace's repository, followed
 * live. A 38px header carries the branch, the sync counts and Refresh; below
 * it the groups VS Code shows (Merge Changes, Staged Changes, Changes) list
 * every changed path with its status letter. A row opens its comparison as
 * VS Code does (Changes: index → working file; Staged: HEAD → index; Merge:
 * HEAD → working file), and its Open File button opens the file itself.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { ScmDiffSide, ScmEntry, ScmHead, ScmSnapshot } from '@squidharness/squid-api-source-control/types'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@squidharness/squid-client-ui-slots'
import {
  IconBranchOutlineRegular, IconFlatListOutlineRegular, IconInspectOutlineRegular, IconRefreshOutlineRegular,
  IconWorkspaceTreeOutlineRegular, Tooltip,
} from '@squidharness/squid-client-ui-primitives'
import { fileAddressFor } from '@squidharness/squid-util-workspace-path'
import { scmDiffAddress } from './diff-address.ts'
import { absolutePathOf, changeCount, rowsOf, type ScmGroupId, type ScmRow } from './model.ts'
import type { SourceControlInjected } from './remote.ts'
import { ScmTree, type ScmRowAction, type ScmTreeHandlers } from './ScmTree.tsx'
import { chipCountOf, forgetChipCount, useShared, viewMode } from './view-state.ts'
import type {} from './locales.ts'
import css from './SourceControlBody.module.css'

/** The body's composed props: the tab it draws, its Host calls, and its copy. */
export type SourceControlBodyProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & SourceControlInjected
  & PropsLocale<'sidebarSourceControl'>

type T = TranslateNS<'sidebarSourceControl'>

/** The header's branch and sync line. */
function HeadView({ head, stashCount, t }: { readonly head: ScmHead; readonly stashCount: number; readonly t: T }): ReactNode {
  const label = head.kind === 'branch' ? head.name
    : head.kind === 'detached' ? t('head.detached', { commit: head.commit })
      : t('head.unborn', { name: head.name })
  return (
    <span className={css.head} data-scm-head={head.kind}>
      <IconBranchOutlineRegular className={css.headIcon} />
      <span className={css.branch} title={label}>{label}</span>
      {head.kind === 'branch' && head.upstream !== undefined && head.ahead !== undefined && head.behind !== undefined && (
        <span className={css.sync} data-scm-sync>
          <span title={t('sync.behind', { count: String(head.behind), upstream: head.upstream })}>{`↓${head.behind}`}</span>
          <span title={t('sync.ahead', { count: String(head.ahead), upstream: head.upstream })}>{`↑${head.ahead}`}</span>
        </span>
      )}
      {stashCount > 0 && <span className={css.stash} title={t('stash', { count: String(stashCount) })}>{`⚑${stashCount}`}</span>}
    </span>
  )
}

/** The comparison each group opens. */
export const GROUP_SIDES: Readonly<Record<ScmGroupId, ScmDiffSide>> = { merge: 'merge', index: 'index', workingTree: 'working-tree' }

/**
 * Whether a row has a comparison to open: a submodule has no file lines, and a
 * directory (listed when untracked files are shown per directory) has no single file.
 * @param entry - the row's entry.
 * @returns true when the row opens a comparison.
 */
export function comparable(entry: ScmEntry): boolean {
  return entry.submodule !== true && !entry.path.endsWith('/')
}

/**
 * The status line for a snapshot that has no groups to draw.
 * @param snapshot - the snapshot, undefined before the first one.
 * @param t - namespace-bound translate.
 * @returns the line, or undefined for a repository.
 */
export function statusLine(snapshot: ScmSnapshot | undefined, t: T): string | undefined {
  if (snapshot === undefined) return t('loading')
  switch (snapshot.kind) {
    case 'git-missing': return t('gitMissing')
    case 'not-a-repository': return t('notRepository')
    case 'dubious-ownership': return t('dubious', { message: snapshot.message })
    case 'failed': return t('failed', { message: snapshot.message })
    case 'repository': return undefined
  }
}

/** The Source Control view of the Session workspace's repository. */
export function SourceControlBody({ useTabInfo, sessionId, useSessions, follow, refresh, t }: SourceControlBodyProps): ReactNode {
  const { tab } = useTabInfo()
  const { signal, actions: tabActions } = tab
  const cwd = useSessions(sessions => sessions.byId[sessionId]?.cwd)
  const [snapshot, setSnapshot] = useState<ScmSnapshot | undefined>()
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const mode = useShared(viewMode)
  useEffect(() => {
    if (cwd === undefined) return
    const controller = new AbortController()
    const lifetime = AbortSignal.any([controller.signal, signal])
    void (async () => {
      for await (const next of follow(sessionId, lifetime)) setSnapshot(next)
    })().catch(() => { /* the supervised stream reports its own terminal failure */ })
    return () => { controller.abort() }
  }, [follow, sessionId, cwd, signal])
  const reload = useCallback(() => {
    void refresh(sessionId).then((next) => { if (next !== undefined && !signal.aborted) setSnapshot(next) })
  }, [refresh, sessionId, signal])
  useEffect(() => tab.actions.bindCommands({ refresh: reload }), [tab.actions, reload])
  // An edit made outside the Host (another editor, a terminal) shows up when the window regains focus.
  useEffect(() => {
    globalThis.addEventListener('focus', reload)
    return () => { globalThis.removeEventListener('focus', reload) }
  }, [reload])
  const repository = snapshot?.kind === 'repository' ? snapshot : undefined
  const count = repository === undefined ? 0 : changeCount(repository)
  // The chip title reads the count this body publishes.
  useEffect(() => { chipCountOf(tab.id).set(count) }, [tab.id, count])
  useEffect(() => () => { forgetChipCount(tab.id) }, [tab.id])
  const rows = useMemo(() => repository === undefined ? [] : rowsOf(repository, mode, collapsed), [repository, mode, collapsed])

  if (cwd === undefined) {
    return <div className={css.status} data-scm-state="no-workspace"><p className={css.statusLine}>{t('noWorkspace')}</p></div>
  }
  const line = statusLine(snapshot, t)
  const openFile = (entry: ScmEntry): void => {
    if (repository === undefined) return
    tabActions.openResource(fileAddressFor(sessionId, cwd, absolutePathOf(repository.root, entry.path)))
  }
  const openDiff = (entry: ScmEntry, group: ScmGroupId): void => {
    if (!comparable(entry)) return
    const { path, origPath } = entry
    tabActions.openResource(scmDiffAddress({ sessionId, side: GROUP_SIDES[group], path, ...origPath === undefined ? {} : { origPath } }))
  }
  const copyPath = (entry: ScmEntry): void => {
    if (repository === undefined) return
    const path = absolutePathOf(repository.root, entry.path)
    void navigator.clipboard.writeText(path).catch(() => { /* clipboard refused: nothing to copy into */ })
  }
  const toggle = (key: string): void => {
    setCollapsed((previous) => {
      const next = new Set(previous)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }
  const actionsOf = (row: ScmRow): ScmRowAction[] => {
    if (row.kind !== 'file') return []
    const { entry, group } = row
    const canOpenFile = entry.status !== 'deleted' && entry.submodule !== true
    return [
      ...comparable(entry) ? [{ id: 'openChanges', label: t('row.openChanges'), run: () => { openDiff(entry, group) } }] : [],
      ...canOpenFile
        ? [{ id: 'openFile', label: t('row.openFile'), icon: <IconInspectOutlineRegular />, inline: true, run: () => { openFile(entry) } }]
        : [],
      { id: 'copyPath', label: t('row.copyPath'), separatorBefore: true, run: () => { copyPath(entry) } },
    ]
  }
  const handlers: ScmTreeHandlers = {
    onOpen: (row) => { openDiff(row.entry, row.group) },
    onToggle: toggle,
    actionsOf,
  }
  const nextMode = mode === 'list' ? 'tree' : 'list'
  const modeLabel = t(nextMode === 'tree' ? 'view.tree' : 'view.list')
  return (
    <div className={css.root} data-scm-state={snapshot?.kind ?? 'loading'}>
      <div className={css.header}>
        {repository !== undefined
          ? <HeadView head={repository.head} stashCount={repository.stashCount} t={t} />
          : <span className={css.head} />}
        <Tooltip label={modeLabel} side="bottom" delayMs={500}>
          <button type="button" className={css.tool} aria-label={modeLabel} data-scm-view-mode={mode}
            onClick={() => { viewMode.set(nextMode) }}>
            {nextMode === 'tree' ? <IconWorkspaceTreeOutlineRegular /> : <IconFlatListOutlineRegular />}
          </button>
        </Tooltip>
        <Tooltip label={t('refresh')} shortcutKeys={tab.refreshShortcut?.keys} side="bottom" delayMs={500}>
          <button type="button" className={css.tool} aria-label={t('refresh')} aria-keyshortcuts={tab.refreshShortcut?.aria}
            data-scm-refresh onClick={reload}>
            <IconRefreshOutlineRegular />
          </button>
        </Tooltip>
      </div>
      <div className={css.body} data-scm-body>
        {line !== undefined && <p className={css.note} data-scm-note>{line}</p>}
        {repository !== undefined && count === 0 && <p className={css.note} data-scm-note="clean">{t('clean')}</p>}
        {repository !== undefined && count > 0 && <ScmTree rows={rows} mode={mode} handlers={handlers} t={t} />}
        {repository?.truncated === true && (
          <p className={css.note} data-scm-note="truncated">{t('truncated', { count: String(count) })}</p>
        )}
      </div>
    </div>
  )
}
