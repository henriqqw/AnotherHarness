/**
 * The Source Control view's body: the Session workspace's repository, followed
 * live. A 38px header carries the branch, the sync counts and Refresh; below
 * it the groups VS Code shows (Merge Changes, Staged Changes, Changes) list
 * every changed path with its status letter. A row opens its comparison as
 * VS Code does (Changes: index → working file; Staged: HEAD → index; Merge:
 * HEAD → working file), and its Open File button opens the file itself.
 */
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import type { ScmDiffSide, ScmEntry, ScmHead, ScmSnapshot } from '@squidharness/squid-api-source-control/types'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@squidharness/squid-client-ui-slots'
import {
  FileTypeIcon, IconBranchOutlineRegular, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular,
  IconInspectOutlineRegular, IconRefreshOutlineRegular, Tooltip, classifyFileType,
} from '@squidharness/squid-client-ui-primitives'
import { fileAddressFor } from '@squidharness/squid-util-workspace-path'
import { scmDiffAddress } from './diff-address.ts'
import { SCM_LETTERS, SCM_TONES, absolutePathOf, changeCount, groupsOf, splitPath, type ScmGroupId, type ScmTone } from './model.ts'
import type { SourceControlInjected } from './remote.ts'
import type {} from './locales.ts'
import css from './SourceControlBody.module.css'

/** The body's composed props: the tab it draws, its Host calls, and its copy. */
export type SourceControlBodyProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & SourceControlInjected
  & PropsLocale<'sidebarSourceControl'>

type T = TranslateNS<'sidebarSourceControl'>

/** CSS class of each tone. */
const TONE_CLASS: Readonly<Record<ScmTone, string | undefined>> = {
  modified: css.toneModified, added: css.toneAdded, deleted: css.toneDeleted, conflicted: css.toneConflicted,
}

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

/** One changed path. */
function Row({ entry, group, onDiff, onOpenFile, t }: {
  readonly entry: ScmEntry
  readonly group: ScmGroupId
  readonly onDiff: (entry: ScmEntry, group: ScmGroupId) => void
  readonly onOpenFile: (entry: ScmEntry) => void
  readonly t: T
}): ReactNode {
  const { name, directory } = splitPath(entry.path)
  const tone = TONE_CLASS[SCM_TONES[entry.status]]
  const status = t(`status.${entry.status}`)
  const title = [entry.path, entry.origPath === undefined ? undefined : t('row.renamedFrom', { path: entry.origPath }),
    entry.submodule === true ? t('row.submodule') : undefined].filter(part => part !== undefined).join('\n')
  return (
    <li className={css.item} data-scm-entry={entry.status}>
      <button type="button" className={css.row} disabled={!comparable(entry)} title={title}
        aria-label={t('row.label', { file: entry.path, status, group: t(`group.${group}`) })}
        onClick={() => { onDiff(entry, group) }}>
        <FileTypeIcon kind={entry.submodule === true ? 'folder' : classifyFileType(name)} size={16} className={css.fileIcon} />
        <span className={clsx(css.name, tone, entry.status === 'deleted' && css.deletedName)}>{name}</span>
        {directory !== '' && <span className={css.directory}>{directory}</span>}
        <span className={clsx(css.letter, tone)} title={status} aria-hidden="true">{SCM_LETTERS[entry.status]}</span>
      </button>
      {entry.status !== 'deleted' && entry.submodule !== true && (
        <button type="button" className={css.rowAction} title={t('row.openFile')} aria-label={`${t('row.openFile')}: ${entry.path}`}
          data-scm-open-file onClick={() => { onOpenFile(entry) }}>
          <IconInspectOutlineRegular />
        </button>
      )}
    </li>
  )
}

/** One collapsible group. */
function Group({ id, entries, collapsed, onToggle, onDiff, onOpenFile, t }: {
  readonly id: ScmGroupId
  readonly entries: readonly ScmEntry[]
  readonly collapsed: boolean
  readonly onToggle: (id: ScmGroupId) => void
  readonly onDiff: (entry: ScmEntry, group: ScmGroupId) => void
  readonly onOpenFile: (entry: ScmEntry) => void
  readonly t: T
}): ReactNode {
  const headingId = `scm-group-${id}`
  return (
    <section className={css.group} data-scm-group={id} aria-labelledby={headingId}>
      <button type="button" id={headingId} className={css.groupHeader} aria-expanded={!collapsed} onClick={() => { onToggle(id) }}>
        {collapsed ? <IconChevronRightOutlineRegular className={css.chevron} /> : <IconChevronDownOutlineRegular className={css.chevron} />}
        <span className={css.groupTitle}>{t(`group.${id}`)}</span>
        <span className={css.count} title={t('group.count', { count: String(entries.length) })}>{entries.length}</span>
      </button>
      {!collapsed && (
        <ul className={css.list}>
          {entries.map(entry => <Row key={entry.path} entry={entry} group={id} onDiff={onDiff} onOpenFile={onOpenFile} t={t} />)}
        </ul>
      )}
    </section>
  )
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
  const [collapsed, setCollapsed] = useState<ReadonlySet<ScmGroupId>>(new Set())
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

  if (cwd === undefined) {
    return <div className={css.status} data-scm-state="no-workspace"><p className={css.statusLine}>{t('noWorkspace')}</p></div>
  }
  const line = statusLine(snapshot, t)
  const repository = snapshot?.kind === 'repository' ? snapshot : undefined
  const onOpenFile = (entry: ScmEntry): void => {
    if (repository === undefined) return
    tabActions.openResource(fileAddressFor(sessionId, cwd, absolutePathOf(repository.root, entry.path)))
  }
  const onDiff = (entry: ScmEntry, group: ScmGroupId): void => {
    const { path, origPath } = entry
    tabActions.openResource(scmDiffAddress({ sessionId, side: GROUP_SIDES[group], path, ...origPath === undefined ? {} : { origPath } }))
  }
  const toggle = (id: ScmGroupId): void => {
    setCollapsed((previous) => {
      const next = new Set(previous)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }
  return (
    <div className={css.root} data-scm-state={snapshot?.kind ?? 'loading'}>
      <div className={css.header}>
        {repository !== undefined
          ? <HeadView head={repository.head} stashCount={repository.stashCount} t={t} />
          : <span className={css.head} />}
        <Tooltip label={t('refresh')} shortcutKeys={tab.refreshShortcut?.keys} side="bottom" delayMs={500}>
          <button type="button" className={css.tool} aria-label={t('refresh')} aria-keyshortcuts={tab.refreshShortcut?.aria}
            data-scm-refresh onClick={reload}>
            <IconRefreshOutlineRegular />
          </button>
        </Tooltip>
      </div>
      <div className={css.body} data-scm-body>
        {line !== undefined && <p className={css.note} data-scm-note>{line}</p>}
        {repository !== undefined && changeCount(repository) === 0 && <p className={css.note} data-scm-note="clean">{t('clean')}</p>}
        {repository !== undefined && changeCount(repository) > 0 && groupsOf(repository).map(group => (
          <Group key={group.id} id={group.id} entries={group.entries} collapsed={collapsed.has(group.id)}
            onToggle={toggle} onDiff={onDiff} onOpenFile={onOpenFile} t={t} />
        ))}
        {repository?.truncated === true && (
          <p className={css.note} data-scm-note="truncated">{t('truncated', { count: String(changeCount(repository)) })}</p>
        )}
      </div>
    </div>
  )
}
