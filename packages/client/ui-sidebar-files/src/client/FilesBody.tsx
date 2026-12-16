/**
 * The file tree's body: the session's workspace root, listed one level at a time.
 *
 * Everything the tree keeps lives in its store, keyed by tab; everything it asks
 * for goes through its injected face. The component itself only decides what to
 * draw for each absolute path and what a click means: a directory toggles, a
 * file opens through the owner's `tabActions` for a `file:` viewer to claim, and
 * anything else is shown but refuses to open. The header uses the shared
 * PathLabel for the root, followed by reload and workspace directory actions.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import clsx from 'clsx'
import type { RemoteFailure } from '@squidharness/squid-api-remotes/client'
import type {
  PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore, TranslateNS,
} from '@squidharness/squid-client-ui-slots'
import {
  FileTypeIcon, IconFolderCloseRegular, IconFolderOpenRegular, IconRefreshOutlineRegular, Tooltip, classifyFileType,
  IconPauseOutlineRegular, IconPlayOutlineRegular, PathLabel, IconEditOutlineRegular, IconBranchOutlineRegular,
} from '@squidharness/squid-client-ui-primitives'
import { fileAddressFor } from '@squidharness/squid-util-workspace-path'
import type { WorkspaceDirectoryEntry, WorkspaceGitFileState } from '@squidharness/squid-api-workspace-files/types'
import type { SessionId } from '@squidharness/squid-session/types'
import { childPath } from './face.ts'
import type { FilesInjected } from './face.ts'
import { parentOf as parentOfPath } from './operations.ts'
import { FileContextMenu, FileDialogView, type ActionTarget, type FileDialog, type FileMenu } from './FileActions.tsx'
import type { FileOperations } from './operations.ts'
import { GIT_LETTERS, NO_DECORATIONS, slashPath, type GitDecorations } from './git-status.ts'
import type { FileReveal } from './reveal.ts'
import type {} from './locales.ts'
import type { FilesTabState, createFilesStore } from './store.ts'
import css from './FilesBody.module.css'

/** What the tree's file actions need: the operations, and a way to tell open views an entry moved. */
export interface FileActionsInjected {
  readonly operations: FileOperations
  /**
   * Read source-control decorations for the tree.
   * @param sessionId - the Session.
   * @param root - the tree's root.
   * @param signal - cancellation.
   * @returns the decorations.
   */
  readonly sourceControl: (sessionId: SessionId, root: string, signal: AbortSignal) => Promise<GitDecorations>
  /** Show a path in the Host's file manager. */
  readonly reveal: FileReveal
  /**
   * @param sessionId - the Session whose workspace changed.
   * @param from - the entry's file address before the change.
   * @param to - its address after a rename; `undefined` after a delete.
   */
  readonly announceMove: (sessionId: string, from: string, to: string | undefined) => void
}

/** The body's composed props: the tab it draws, its store, its face, and its copy. */
export type FilesBodyProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & PropsRenderSlots<'sidebar.right.tab.files.actions'>
  & PropsStore<ReturnType<typeof createFilesStore>>
  & FilesInjected
  & FileActionsInjected
  & PropsLocale<'sidebarFiles'>

/** Natural, case-insensitive name order, so `file2` precedes `file10`. */
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * Order one level's entries for display: directories first, then everything
 * else, each group by name. The endpoint's order is a listing fact; this is the
 * reader's.
 * @param entries - the listing as the endpoint returned it.
 * @returns a new array, directories first, then by name within each group.
 */
export function orderEntries(entries: readonly WorkspaceDirectoryEntry[]): WorkspaceDirectoryEntry[] {
  return [...entries].sort((left, right) => {
    const group = Number(right.type === 'directory') - Number(left.type === 'directory')
    return group !== 0 ? group : byName.compare(left.name, right.name)
  })
}

/**
 * Say why a directory could not be listed, in terms of the directory.
 * @param t - namespace-bound translate.
 * @param failure - the settled Remote failure.
 * @returns the line to show under the directory.
 */
export function failureLine(t: TranslateNS<'sidebarFiles'>, failure: RemoteFailure): string {
  switch (failure.code) {
    case 'workspace-file/not-found': return t('error.notFound')
    case 'workspace-file/outside-workspace': return t('error.outsideWorkspace')
    case 'workspace-file/not-directory': return t('error.notDirectory')
    // Carrier and unclassified host failures reach the reader as themselves:
    // this tree knows nothing useful to add to a transport-level message.
    default: return t('error.unavailable', { message: failure.message })
  }
}

/** What every level shares: the tab's tree and the two gestures. */
interface TreeContext {
  readonly state: FilesTabState
  /** Source-control decorations. */
  readonly git: GitDecorations
  readonly onToggle: (parent: string, path: string) => void
  readonly onOpen: (path: string) => void
  /** Open the context menu for a row. @param event - the pointer event. @param target - the row. */
  readonly onMenu: (event: ReactMouseEvent, target: ActionTarget) => void
  /** Rename (F2) or delete (Delete) a focused row. @param event - the key event. @param target - the row. */
  readonly onKey: (event: ReactKeyboardEvent, target: ActionTarget) => void
  readonly t: TranslateNS<'sidebarFiles'>
}

/** One entry's row, and its children when it is an expanded directory. */
function Entry({ parent, entry, tree }: { parent: string; entry: WorkspaceDirectoryEntry; tree: TreeContext }): ReactNode {
  const path = childPath(parent, entry.name)
  if (entry.type === 'directory') {
    const expanded = tree.state.expanded.includes(path)
    return (
      <li className={css.item} data-files-entry="directory" data-files-path={path}>
        <button type="button" className={css.row} aria-expanded={expanded} onClick={() => { tree.onToggle(parent, path) }}
          onContextMenu={(event) => { tree.onMenu(event, { path, type: 'directory' }) }}
          onKeyDown={(event) => { tree.onKey(event, { path, type: 'directory' }) }}>
          {expanded ? <IconFolderOpenRegular className={css.icon} /> : <IconFolderCloseRegular className={css.icon} />}
          <GitName name={entry.name} state={tree.git.folders.get(slashPath(path))} folder t={tree.t} />
        </button>
        {expanded && <ul className={css.level}><Level path={path} tree={tree} /></ul>}
      </li>
    )
  }
  if (entry.type === 'file') {
    return (
      <li className={css.item} data-files-entry="file" data-files-path={path}>
        <button type="button" className={css.row} onClick={() => { tree.onOpen(path) }}
          onContextMenu={(event) => { tree.onMenu(event, { path, type: 'file' }) }}
          onKeyDown={(event) => { tree.onKey(event, { path, type: 'file' }) }}>
          <FileTypeIcon kind={classifyFileType(entry.name)} size={16} className={css.fileIcon} />
          <GitName name={entry.name} state={tree.git.files.get(slashPath(path))} t={tree.t} />
        </button>
      </li>
    )
  }
  return (
    <li className={css.item} data-files-entry="other" data-files-path={path}>
      <span className={clsx(css.row, css.other)} aria-disabled="true" title={tree.t('entry.other')}>
        <span className={css.name}>{entry.name}</span>
      </span>
    </li>
  )
}

/** CSS class for each source-control state. */
const GIT_CLASS: Readonly<Record<WorkspaceGitFileState, string | undefined>> = {
  modified: css.gitModified, added: css.gitAdded, untracked: css.gitAdded, deleted: css.gitDeleted, conflicted: css.gitConflicted,
}

/** A row's name in its source-control color, with the state letter for files and a dot for folders. */
function GitName({ name, state, folder = false, t }: {
  readonly name: string
  readonly state: WorkspaceGitFileState | undefined
  readonly folder?: boolean
  readonly t: TranslateNS<'sidebarFiles'>
}): ReactNode {
  if (state === undefined) return <span className={css.name}>{name}</span>
  return <>
    <span className={clsx(css.name, GIT_CLASS[state])} data-files-git={state}>{name}</span>
    <span className={clsx(css.gitBadge, GIT_CLASS[state])} title={t(`git.${state}`)}>{folder ? '•' : GIT_LETTERS[state]}</span>
  </>
}

/** The flat list of changed files, like VS Code's Source Control view. */
function ChangesList({ git, root, onOpen, onMenu, t }: {
  git: GitDecorations
  root: string
  onOpen: (path: string) => void
  onMenu: TreeContext['onMenu']
  t: TranslateNS<'sidebarFiles'>
}): ReactNode {
  if (!git.repository) return <p className={css.note} data-files-changes="none">{t('changes.noRepository')}</p>
  if (git.changes.length === 0) return <p className={css.note} data-files-changes="empty">{t('changes.empty')}</p>
  const base = slashPath(root)
  return (
    <ul className={css.level} data-files-changes="list">
      {git.changes.map(({ path, state }) => {
        const relative = path.slice(base.length + 1)
        const slash = relative.lastIndexOf('/')
        return (
          <li key={path} className={css.item} data-files-change={state}>
            <button type="button" className={css.row} disabled={state === 'deleted'} onClick={() => { onOpen(path) }}
              onContextMenu={(event) => { onMenu(event, { path, type: 'file' }) }}>
              <FileTypeIcon kind={classifyFileType(relative)} size={16} className={css.fileIcon} />
              <span className={clsx(css.name, GIT_CLASS[state])}>{relative.slice(slash + 1)}</span>
              {slash > 0 && <span className={css.changeDir}>{relative.slice(0, slash)}</span>}
              <span className={clsx(css.gitBadge, GIT_CLASS[state])} title={t(`git.${state}`)}>{GIT_LETTERS[state]}</span>
            </button>
          </li>
        )
      })}
      {git.truncated && <li className={css.note}>{t('truncated')}</li>}
    </ul>
  )
}

/** One directory's rows: its state while listing, its entries once listed. */
function Level({ path, tree }: { path: string; tree: TreeContext }): ReactNode {
  const { state, t } = tree
  const level = state.levels[path]
  if (level === undefined || level.kind === 'loading') {
    return <li className={css.note} data-files-row="loading">{t('loading')}</li>
  }
  if (level.kind === 'failed') {
    return (
      <li className={css.note} data-files-row="failed" data-files-code={level.failure.code}>
        {failureLine(t, level.failure)}
      </li>
    )
  }
  const entries = orderEntries(level.level.entries)
  return (
    <>
      {level.failure !== undefined && <li className={css.note} data-files-row="failed">{failureLine(t, level.failure)}</li>}
      {entries.length === 0 && <li className={css.note} data-files-row="empty">{t('empty')}</li>}
      {entries.map(entry => <Entry key={entry.name} parent={path} entry={entry} tree={tree} />)}
      {level.level.truncated && <li className={css.note} data-files-row="truncated">{t('truncated')}</li>}
    </>
  )
}

/** The file tree's body: the workspace root and whatever the reader has opened under it. */
export function FilesBody({
  useTabInfo, sessionId, useSessions, useStore, actions,
  start, refresh, setAutoRefresh, toggle, t, renderSlot, operations, announceMove, sourceControl, reveal,
}: FilesBodyProps): ReactNode {
  const [menu, setMenu] = useState<FileMenu | undefined>()
  const [git, setGit] = useState<GitDecorations>(NO_DECORATIONS)
  const [gitTick, setGitTick] = useState(0)
  const [showChanges, setShowChanges] = useState(false)
  const [canReveal, setCanReveal] = useState(false)
  useEffect(() => {
    let live = true
    void reveal.available().then((value) => { if (live) setCanReveal(value) })
    return () => { live = false }
  }, [reveal])
  // Re-read the decorations when the tree changes on disk, when the reader
  // reloads, and when the window regains focus (an edit made elsewhere).
  useEffect(() => {
    const again = (): void => { setGitTick(tick => tick + 1) }
    globalThis.addEventListener('focus', again)
    return () => { globalThis.removeEventListener('focus', again) }
  }, [])
  const [dialog, setDialog] = useState<FileDialog | undefined>()
  const closeMenu = useCallback(() => { setMenu(undefined) }, [])
  const { tab } = useTabInfo()
  useEffect(() => tab.actions.bindCommands({ refresh: () => { refresh(tab.id) } }), [tab.actions, tab.id, refresh])
  const { signal, actions: tabActions } = tab
  const cwd = useSessions(sessions => sessions.byId[sessionId]?.cwd)
  const state = useStore(store => store.byTab[tab.id])
  const treeRoot = state?.root
  const levels = state?.levels
  useEffect(() => {
    if (treeRoot === undefined) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void sourceControl(sessionId, treeRoot, controller.signal).then((next) => { if (!controller.signal.aborted) setGit(next) })
    }, 300)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [sourceControl, sessionId, treeRoot, levels, gitTick])
  const bodyRef = useRef<HTMLDivElement>(null)
  const scrollTopRef = useRef(0)
  // Come back where the reader was: loaded levels outlive the body in the
  // store, so a remounted tree lays out at its full height before this runs
  // and the stored offset re-lands exactly. A fresh tree stores 0.
  const seeded = state !== undefined
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (seeded && body !== null) {
      body.scrollTop = state.scrollTop
      scrollTopRef.current = body.scrollTop
    }
  }, [seeded])
  // Scrolling only moves the ref; the store hears about it once, on unmount,
  // so a scroll neither re-renders the tree nor writes after the owner's
  // abort has forgotten the bucket.
  useEffect(() => () => {
    if (seeded && !signal.aborted) actions.scrolled(tab.id, scrollTopRef.current)
  }, [seeded, signal, tab.id, actions])
  useEffect(() => {
    // A bucket gone because the record aborted must not be re-seeded by a
    // component that has not unmounted yet.
    if (state !== undefined || cwd === undefined || signal.aborted) return
    start(tab.id, cwd, signal)
  }, [state, cwd, tab.id, signal, start])

  if (cwd === undefined) {
    return (
      <div className={css.status} data-files-state="no-workspace">
        <p className={css.statusLine}>{t('noWorkspace')}</p>
      </div>
    )
  }
  if (state === undefined) return null
  const tree: TreeContext = {
    state,
    git,
    onToggle: (parent, path) => { toggle(tab.id, parent, path, state.expanded, signal) },
    // Every row is under the tree's root, so its address is session-relative.
    onOpen: (path) => { tabActions.openResource(fileAddressFor(sessionId, state.root, path)) },
    onMenu: (event, target) => {
      event.preventDefault()
      event.stopPropagation()
      setMenu({ x: event.clientX, y: event.clientY, target, directory: target.type === 'directory' ? target.path : parentOfPath(target.path) })
    },
    onKey: (event, target) => {
      if (event.key === 'F2') setDialog({ kind: 'rename', target })
      else if (event.key === 'Delete') setDialog({ kind: 'delete', target })
      else return
      event.preventDefault()
    },
    t,
  }
  const finish = (done: FileDialog, path: string | undefined): void => {
    setDialog(undefined)
    refresh(tab.id)
    const address = (target: string): string => fileAddressFor(sessionId, state.root, target)
    // A new file opens in the preview, ready to edit.
    if (done.kind === 'create-file' && path !== undefined) tabActions.openResource(address(path))
    // Open views of a renamed or deleted entry follow it or close.
    if (done.kind === 'rename' && path !== undefined) announceMove(sessionId, address(done.target.path), address(path))
    if (done.kind === 'delete') announceMove(sessionId, address(done.target.path), undefined)
  }
  const reload = (): void => {
    refresh(tab.id)
    setGitTick(tick => tick + 1)
  }
  return (
    <div className={css.root} data-files-state="tree" data-files-root={state.root}>
      <div className={css.header}>
        <PathLabel path={state.root} className={css.path} data-files-path />
        <span hidden>
          <button type="button" className={css.tool} aria-label={t('autoRefresh')}
            aria-pressed={state.autoRefresh} data-files-auto-refresh
            title={t(state.autoRefresh ? 'autoRefresh.disable' : 'autoRefresh.enable')}
            onClick={() => { setAutoRefresh(tab.id, !state.autoRefresh) }}>
            {state.autoRefresh ? <IconPauseOutlineRegular /> : <IconPlayOutlineRegular />}
          </button>
        </span>
        <Tooltip label={t('reload')} shortcutKeys={tab.refreshShortcut?.keys} side="bottom" delayMs={500}>
          <button
            type="button"
            className={css.tool}
            aria-label={t('reload')}
            aria-keyshortcuts={tab.refreshShortcut?.aria}
            data-files-reload
            onClick={reload}
          >
            <IconRefreshOutlineRegular />
          </button>
        </Tooltip>
        <Tooltip label={t('action.newFile')} side="bottom" delayMs={500}>
          <button type="button" className={css.tool} aria-label={t('action.newFile')} data-files-new-file
            onClick={() => { setDialog({ kind: 'create-file', directory: state.root }) }}>
            <IconEditOutlineRegular />
          </button>
        </Tooltip>
        <Tooltip label={t('action.newFolder')} side="bottom" delayMs={500}>
          <button type="button" className={css.tool} aria-label={t('action.newFolder')} data-files-new-folder
            onClick={() => { setDialog({ kind: 'create-folder', directory: state.root }) }}>
            <IconFolderCloseRegular />
          </button>
        </Tooltip>
        {git.repository && (
          <Tooltip label={t('changes.toggle')} side="bottom" delayMs={500}>
            <button type="button" className={clsx(css.tool, css.changesTool)} aria-label={t('changes.toggle')} aria-pressed={showChanges}
              data-files-changes-toggle onClick={() => { setShowChanges(value => !value) }}>
              <IconBranchOutlineRegular />
              {git.changes.length > 0 && <span className={css.changesCount}>{git.changes.length}</span>}
            </button>
          </Tooltip>
        )}
        {renderSlot('sidebar.right.tab.files.actions', {
          absolutePath: state.root,
        })}
      </div>
      <div
        ref={bodyRef}
        className={css.body}
        data-files-body
        onScroll={(event) => { scrollTopRef.current = event.currentTarget.scrollTop }}
        onContextMenu={(event) => {
          event.preventDefault()
          setMenu({ x: event.clientX, y: event.clientY, target: undefined, directory: state.root })
        }}
      >
        {showChanges
          ? <ChangesList git={git} root={state.root} onOpen={tree.onOpen} onMenu={tree.onMenu} t={t} />
          : <ul className={css.level}><Level path={state.root} tree={tree} /></ul>}
      </div>
      {menu !== undefined && (
        <FileContextMenu menu={menu} onDialog={setDialog} onClose={closeMenu} t={t}
          {...canReveal ? { onReveal: (path: string) => { void reveal.reveal(path) } } : {}} />
      )}
      {dialog !== undefined && (
        <FileDialogView dialog={dialog} sessionId={sessionId} operations={operations} onDone={finish}
          onClose={() => { setDialog(undefined) }} t={t} />
      )}
    </div>
  )
}
