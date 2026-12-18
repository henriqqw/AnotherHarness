/**
 * The Source Control view's body: the Session workspace's repository, followed
 * live, with VS Code's controls. A 38px header carries the branch chip (which
 * opens the branch picker), the sync counts, the list/tree toggle, Refresh and
 * the overflow menu (Pull, Push, Fetch, Commit All, Undo Last Commit, stash,
 * abort, trust). Below it sit the commit box with its primary button, a line
 * for an operation in progress or a failed one, and the groups VS Code shows
 * (Merge Changes, Staged Changes, Changes). A row opens its comparison; its
 * inline actions open, discard, stage or unstage it.
 *
 * Operations that can run repository commands ask for the workspace's trust
 * first; discard, stage-all-and-commit and undo confirm first; a running
 * operation locks the others.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type {
  ScmCheckoutInput, ScmDiffSide, ScmDiscardTarget, ScmEntry, ScmHead, ScmPathTarget, ScmRefList, ScmRepositorySnapshot, ScmSnapshot,
} from '@squidharness/squid-api-source-control/types'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@squidharness/squid-client-ui-slots'
import {
  IconBranchOutlineRegular, IconCloseOutlineRegular, IconDiscardOutlineRegular, IconEllipsisOutlineRegular, IconFlatListOutlineRegular,
  IconInspectOutlineRegular, IconLoadingOutlineRegular, IconMinusOutlineRegular, IconPlusOutlineRegular, IconRefreshOutlineRegular,
  IconWorkspaceTreeOutlineRegular, Menu, Tooltip, type MenuEntry,
} from '@squidharness/squid-client-ui-primitives'
import { fileAddressFor } from '@squidharness/squid-util-workspace-path'
import { BranchPicker } from './BranchPicker.tsx'
import { CommitBox, type ScmCommitKind } from './CommitBox.tsx'
import { useMessageGeneration } from './generate.ts'
import { scmCommitAddress, scmDiffAddress } from './diff-address.ts'
import {
  absolutePathOf, changeCount, commitBranchOf, primaryActionOf, rowsOf, splitPath, type ScmGroupId, type ScmRow,
} from './model.ts'
import type { ScmOperation, SourceControlInjected } from './remote.ts'
import { ConfirmDialog, PublishDialog, TrustDialog } from './ScmDialogs.tsx'
import { ScmGraph } from './ScmGraph.tsx'
import { ScmTree, type ScmRowAction, type ScmTreeHandlers } from './ScmTree.tsx'
import { chipCountOf, draftOf, forgetChipCount, useShared, viewMode } from './view-state.ts'
import type {} from './locales.ts'
import css from './SourceControlBody.module.css'

/** The body's composed props: the tab it draws, its Host calls, and its copy. */
export type SourceControlBodyProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & SourceControlInjected
  & PropsLocale<'sidebarSourceControl'>

type T = TranslateNS<'sidebarSourceControl'>

/** Where Git's installers are; the not-installed state links there. */
const GIT_DOWNLOADS_URL = 'https://git-scm.com/downloads'

/** Operations that reach a remote; the sync counts spin while one runs. */
const NETWORK_OPERATIONS: ReadonlySet<ScmOperation['kind']> = new Set(['fetch', 'pull', 'push', 'sync'])

/** Operations that run no repository command and so need no trust. */
const TRUST_FREE: ReadonlySet<ScmOperation['kind']> = new Set(['trust', 'revokeTrust', 'init'])

/** Failure codes the view words itself; others show Git's message alone. */
const WORDED_FAILURES = new Set([
  'scm/index-locked', 'scm/nothing-to-commit', 'scm/checkout-would-overwrite', 'scm/conflict', 'scm/auth-failed', 'scm/push-rejected',
  'scm/no-upstream', 'scm/timeout',
] as const)

type WordedFailure = typeof WORDED_FAILURES extends ReadonlySet<infer Code> ? Code : never

/** A failed operation as the view shows it, with what to run again. */
interface Failure {
  readonly code: string
  readonly message: string
  /** The operations that did not run, from the failed one on. */
  readonly remaining: readonly ScmOperation[]
}

/** The open dialog. */
type Dialog =
  | { readonly kind: 'trust'; readonly then: readonly ScmOperation[]; readonly after?: () => void }
  | { readonly kind: 'discard'; readonly paths: readonly ScmDiscardTarget[] }
  | { readonly kind: 'stageAndCommit'; readonly then: readonly ScmOperation[]; readonly after: () => void }
  | { readonly kind: 'undo' }
  | { readonly kind: 'branches' }
  | { readonly kind: 'publish'; readonly branch: string; readonly remotes: readonly string[] }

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

/**
 * The paths an entry operation sends, with a rename's source.
 * @param entries - the entries.
 * @returns the targets.
 */
function targetsOf(entries: readonly ScmEntry[]): ScmPathTarget[] {
  return entries.map(entry => entry.origPath === undefined ? { path: entry.path } : { path: entry.path, origPath: entry.origPath })
}

/**
 * The paths a discard sends, each with whether Git tracks it.
 * @param entries - the entries.
 * @returns the targets.
 */
function discardTargetsOf(entries: readonly ScmEntry[]): ScmDiscardTarget[] {
  return entries.map(entry => ({ path: entry.path, untracked: entry.status === 'untracked' }))
}

/**
 * Whether a failure code is one the view words itself.
 * @param code - the failure code.
 * @returns true for a worded code.
 */
function isWorded(code: string): code is WordedFailure {
  return (WORDED_FAILURES as ReadonlySet<string>).has(code)
}

/** The header's branch chip and sync counts. */
function HeadView({ head, stashCount, syncing, onBranches, t }: {
  readonly head: ScmHead
  readonly stashCount: number
  readonly syncing: boolean
  readonly onBranches: (() => void) | undefined
  readonly t: T
}): ReactNode {
  const label = head.kind === 'branch' ? head.name
    : head.kind === 'detached' ? t('head.detached', { commit: head.commit })
      : t('head.unborn', { name: head.name })
  return (
    <span className={css.head} data-scm-head={head.kind}>
      <button type="button" className={css.branchChip} disabled={onBranches === undefined} title={t('branch.open')}
        aria-label={t('branch.chip', { branch: label })} data-scm-branch onClick={onBranches}>
        <IconBranchOutlineRegular className={css.headIcon} />
        <span className={css.branch}>{label}</span>
      </button>
      {syncing && <span className={css.spinner} role="status" aria-label={t('sync.running')} data-scm-syncing><IconLoadingOutlineRegular /></span>}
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

/** A failed operation's line, with the follow-up its code calls for. */
function FailureLine({ failure, locked, onDismiss, onRetry, onPull, onPublish, onConnectors, t }: {
  readonly failure: Failure
  readonly locked: boolean
  readonly onDismiss: () => void
  readonly onRetry: (operations: readonly ScmOperation[]) => void
  readonly onPull: () => void
  readonly onPublish: () => void
  readonly onConnectors?: () => void
  readonly t: T
}): ReactNode {
  const { code, message, remaining } = failure
  const [first] = remaining
  const action = (label: string, run: () => void, id: string): ReactNode => (
    <button type="button" className={css.bannerAction} disabled={locked} data-scm-failure-action={id} onClick={run}>{label}</button>
  )
  const worded = isWorded(code)
  return (
    <div className={css.failure} role="alert" data-scm-failure={code}>
      <p className={css.failureText}>
        {worded ? t(`error.${code}`) : message}
        {worded && message !== '' && <span className={css.failureDetail}>{message}</span>}
      </p>
      <span className={css.noteActions}>
        {code === 'scm/push-rejected' && action(t('error.pull'), onPull, 'pull')}
        {code === 'scm/auth-failed' && onConnectors !== undefined && action(t('error.connectors'), onConnectors, 'connectors')}
        {code === 'scm/index-locked' && remaining.length > 0 && action(t('error.retry'), () => { onRetry(remaining) }, 'retry')}
        {code === 'scm/no-upstream' && action(t('primary.publish'), onPublish, 'publish')}
        {code === 'scm/checkout-would-overwrite' && first?.kind === 'checkout'
          && action(t('error.stashSwitch'), () => { onRetry([{ ...first, stash: true }, ...remaining.slice(1)]) }, 'stashSwitch')}
        <button type="button" className={css.tool} aria-label={t('error.dismiss')} onClick={onDismiss}>
          <IconCloseOutlineRegular />
        </button>
      </span>
    </div>
  )
}

/** The Source Control view of the Session workspace's repository. */
export function SourceControlBody(props: SourceControlBodyProps): ReactNode {
  const {
    useTabInfo, sessionId, useSessions, follow, refresh, refs: listRefs, history, operate, openConnectors, messageModel, generateMessage, t,
  } = props
  const { tab } = useTabInfo()
  const { signal, actions: tabActions } = tab
  const cwd = useSessions(sessions => sessions.byId[sessionId]?.cwd)
  const [snapshot, setSnapshot] = useState<ScmSnapshot | undefined>()
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState<ScmOperation['kind'] | undefined>()
  const [failure, setFailure] = useState<Failure | undefined>()
  const [dialog, setDialog] = useState<Dialog | undefined>()
  const [refList, setRefList] = useState<ScmRefList | undefined>()
  const [overflowOpen, setOverflowOpen] = useState(false)
  // Bumped after every operation, so the Graph reads a history a commit, sync or checkout changed.
  const [operations, setOperations] = useState(0)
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
  const repository: ScmRepositorySnapshot | undefined = snapshot?.kind === 'repository' ? snapshot : undefined
  const count = repository === undefined ? 0 : changeCount(repository)
  // The chip title reads the count this body publishes.
  useEffect(() => { chipCountOf(tab.id).set(count) }, [tab.id, count])
  useEffect(() => () => { forgetChipCount(tab.id) }, [tab.id])
  const rows = useMemo(() => repository === undefined ? [] : rowsOf(repository, mode, collapsed), [repository, mode, collapsed])

  if (cwd === undefined) {
    return <div className={css.status} data-scm-state="no-workspace"><p className={css.statusLine}>{t('noWorkspace')}</p></div>
  }

  const locked = busy !== undefined
  const execute = async (operations: readonly ScmOperation[], after?: () => void): Promise<void> => {
    setFailure(undefined)
    setBusy(operations[0]?.kind)
    try {
      for (const [index, operation] of operations.entries()) {
        const result = await operate(sessionId, operation)
        if (result.ok) continue
        const remaining = operations.slice(index)
        if (result.code === 'scm/untrusted') setDialog({ kind: 'trust', then: remaining, ...after === undefined ? {} : { after } })
        else setFailure({ code: result.code, message: result.message, remaining })
        return
      }
      after?.()
    } finally {
      setBusy(undefined)
      setOperations(count => count + 1)
      reload()
    }
  }
  /**
   * Run operations in order, stopping at the first failure. An untrusted
   * workspace asks for trust first and runs them after it.
   * @param operations - what to run.
   * @param after - called when every operation succeeded.
   */
  const run = (operations: readonly ScmOperation[], after?: () => void): void => {
    if (locked || operations.length === 0) return
    if (repository?.trusted === false && operations.some(operation => !TRUST_FREE.has(operation.kind))) {
      setDialog({ kind: 'trust', then: operations, ...after === undefined ? {} : { after } })
      return
    }
    void execute(operations, after)
  }
  const openBranches = (): void => {
    setRefList(undefined)
    setDialog({ kind: 'branches' })
    void listRefs(sessionId).then((list) => { setRefList(list ?? { refs: [], remotes: [] }) })
  }
  const publish = (): void => {
    if (repository?.head.kind !== 'branch') return
    const branch = repository.head.name
    void listRefs(sessionId).then((list) => {
      const remotes = list?.remotes ?? []
      const [only] = remotes
      if (remotes.length === 0) setFailure({ code: 'local/no-remote', message: t('publish.noRemote'), remaining: [] })
      else if (remotes.length === 1 && only !== undefined) run([{ kind: 'push', input: { publish: { remote: only, branch } } }])
      else setDialog({ kind: 'publish', branch, remotes })
    })
  }
  const pushOperation = (): ScmOperation | undefined =>
    repository?.head.kind === 'branch' && repository.head.upstream !== undefined ? { kind: 'push', input: {} } : undefined
  const commit = (kind: ScmCommitKind, stageEverything = false): void => {
    if (repository === undefined) return
    const draft = draftOf(repository.root)
    const message = draft.get()
    const amend = kind === 'amend'
    if (message.trim() === '' && !amend && repository.operation !== 'merge') {
      setFailure({ code: 'local/empty-message', message: t('commit.emptyMessage'), remaining: [] })
      return
    }
    const push = pushOperation()
    const then: ScmOperation[] = [
      { kind: 'commit', input: { message, ...amend ? { amend: true } : {} } },
      ...kind === 'commitPush' && push !== undefined ? [push] : [],
      ...kind === 'commitSync' ? [{ kind: 'sync' } as const] : [],
    ]
    const clear = (): void => {
      draft.set('')
      // Commit & Push on a branch without an upstream publishes it, as VS Code does.
      if (kind === 'commitPush' && push === undefined) publish()
    }
    const unstaged = [...repository.groups.merge, ...repository.groups.workingTree]
    if (stageEverything || (repository.groups.index.length === 0 && !amend)) {
      if (unstaged.length === 0) {
        setFailure({ code: 'scm/nothing-to-commit', message: '', remaining: [] })
        return
      }
      const all: ScmOperation[] = [{ kind: 'stage', paths: targetsOf(unstaged) }, ...then]
      if (stageEverything) run(all, clear)
      else setDialog({ kind: 'stageAndCommit', then: all, after: clear })
      return
    }
    run(then, clear)
  }
  const checkout = (input: ScmCheckoutInput): void => {
    setDialog(undefined)
    run([{ kind: 'checkout', input, stash: false }])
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
  const askDiscard = (entries: readonly ScmEntry[]): void => {
    const paths = discardTargetsOf(entries.filter(entry => entry.submodule !== true))
    if (paths.length > 0) setDialog({ kind: 'discard', paths })
  }
  /** The stage, unstage and discard actions over some entries of a group, for a file, or for a folder or the whole group. */
  const changeActions = (group: ScmGroupId, entries: readonly ScmEntry[], many: boolean): ScmRowAction[] => {
    if (group === 'index') {
      return [{
        id: 'unstage', label: t(many ? 'action.unstageAll' : 'action.unstage'), icon: <IconMinusOutlineRegular />, inline: true,
        disabled: locked, run: () => { run([{ kind: 'unstage', paths: targetsOf(entries) }]) },
      }]
    }
    const stage: ScmRowAction = {
      id: 'stage', label: t(many ? 'action.stageAll' : 'action.stage'), icon: <IconPlusOutlineRegular />, inline: true,
      disabled: locked, run: () => { run([{ kind: 'stage', paths: targetsOf(entries) }]) },
    }
    if (group === 'merge') return [stage]
    return [{
      id: 'discard', label: t(many ? 'action.discardAll' : 'action.discard'), icon: <IconDiscardOutlineRegular />, inline: true,
      danger: true, disabled: locked, run: () => { askDiscard(entries) },
    }, stage]
  }
  const actionsOf = (row: ScmRow): ScmRowAction[] => {
    if (row.kind !== 'file') return changeActions(row.group, row.entries, true)
    const { entry, group } = row
    const canOpenFile = entry.status !== 'deleted' && entry.submodule !== true
    return [
      ...comparable(entry) ? [{ id: 'openChanges', label: t('row.openChanges'), run: () => { openDiff(entry, group) } }] : [],
      ...canOpenFile
        ? [{ id: 'openFile', label: t('row.openFile'), icon: <IconInspectOutlineRegular />, inline: true, run: () => { openFile(entry) } }]
        : [],
      ...changeActions(group, [entry], false),
      { id: 'copyPath', label: t('row.copyPath'), separatorBefore: true, run: () => { copyPath(entry) } },
    ]
  }
  const handlers: ScmTreeHandlers = {
    onOpen: (row) => { openDiff(row.entry, row.group) },
    onToggle: toggle,
    actionsOf,
    spaceAction: row => row.group === 'index' ? 'unstage' : 'stage',
    deleteAction: row => row.group === 'workingTree' ? 'discard' : undefined,
  }

  const nextMode = mode === 'list' ? 'tree' : 'list'
  const modeLabel = t(nextMode === 'tree' ? 'view.tree' : 'view.list')
  const head = repository?.head
  const hasUpstream = head?.kind === 'branch' && head.upstream !== undefined
  const overflow: MenuEntry[] = repository === undefined ? [] : [
    { id: 'pull', label: t('menu.pull'), disabled: locked || !hasUpstream },
    { id: 'push', label: t('menu.push'), disabled: locked || head?.kind !== 'branch' },
    { id: 'fetch', label: t('menu.fetch'), disabled: locked },
    { type: 'separator', id: 'sep-commit' },
    { id: 'commitAll', label: t('menu.commitAll'), disabled: locked || count === 0 },
    { id: 'undo', label: t('menu.undo'), disabled: locked || head?.kind === 'unborn' },
    { type: 'separator', id: 'sep-stash' },
    { id: 'stash', label: t('menu.stash'), disabled: locked || count === 0 },
    { id: 'stashUntracked', label: t('menu.stashUntracked'), disabled: locked || count === 0 },
    { id: 'stashPop', label: t('menu.stashPop'), disabled: locked || repository.stashCount === 0 },
    ...repository.operation === undefined ? [] : [
      { type: 'separator' as const, id: 'sep-operation' },
      { id: 'abort', label: t(`operation.abort.${repository.operation}`), disabled: locked },
    ],
    { type: 'separator', id: 'sep-trust' },
    repository.trusted
      ? { id: 'revokeTrust', label: t('menu.trusted'), disabled: locked }
      : { id: 'trust', label: t('menu.trust'), disabled: locked },
  ]
  const onOverflow = (id: string): void => {
    setOverflowOpen(false)
    switch (id) {
      case 'pull': run([{ kind: 'pull' }]); break
      case 'push': {
        const push = pushOperation()
        if (push === undefined) publish()
        else run([push])
        break
      }
      case 'fetch': run([{ kind: 'fetch' }]); break
      case 'commitAll': commit('commit', true); break
      case 'undo': setDialog({ kind: 'undo' }); break
      case 'stash': run([{ kind: 'stash', includeUntracked: false }]); break
      case 'stashUntracked': run([{ kind: 'stash', includeUntracked: true }]); break
      case 'stashPop': run([{ kind: 'stashPop' }]); break
      case 'abort': run([{ kind: 'abortOperation' }]); break
      case 'trust': run([{ kind: 'trust' }]); break
      case 'revokeTrust': run([{ kind: 'revokeTrust' }]); break
    }
  }
  const primary = repository === undefined ? undefined : primaryActionOf(repository)
  const generation = useMessageGeneration({
    messageModel, generateMessage, sessionId, draft: draftOf(repository?.root ?? ''), revision: snapshot,
  })
  const blocked = repository === undefined ? undefined
    : locked ? t('commit.busy')
      : head?.kind === 'unborn' && count === 0 ? t('commit.unbornEmpty') : undefined
  const operation = repository?.operation
  const canContinue = operation !== undefined && operation !== 'merge' && repository?.groups.merge.length === 0
  const repoName = repository === undefined ? '' : splitPath(repository.root.replaceAll('\\', '/').replace(/\/$/, '')).name

  return (
    <div className={css.root} data-scm-state={snapshot?.kind ?? 'loading'} aria-busy={locked}>
      <div className={css.header}>
        {repository !== undefined
          ? <HeadView head={repository.head} stashCount={repository.stashCount} syncing={busy !== undefined && NETWORK_OPERATIONS.has(busy)}
            onBranches={locked ? undefined : openBranches} t={t} />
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
        {repository !== undefined && (
          <Menu open={overflowOpen} align="end" autoFocus items={overflow} onSelect={onOverflow} onClose={() => { setOverflowOpen(false) }}
            anchor={
              <button type="button" className={css.tool} aria-label={t('menu.more')} aria-haspopup="menu" aria-expanded={overflowOpen}
                data-scm-overflow onClick={() => { setOverflowOpen(open => !open) }}>
                <IconEllipsisOutlineRegular />
              </button>
            } />
        )}
      </div>
      <div className={css.body} data-scm-body>
        {repository !== undefined && primary !== undefined && (
          <CommitBox draft={draftOf(repository.root)} branch={commitBranchOf(repository)} primary={primary} blocked={blocked}
            staged={repository.groups.index.length} generation={generation}
            onCommit={(kind) => { commit(kind) }}
            onPrimary={() => { if (primary.kind === 'publish') publish(); else run([{ kind: 'sync' }]) }} t={t} />
        )}
        {repository?.trusted === false && (
          <p className={css.banner} data-scm-untrusted>
            <span>{t('trust.banner')}</span>
            <button type="button" className={css.bannerAction} disabled={locked} onClick={() => { run([{ kind: 'trust' }]) }}>
              {t('trust.bannerAction')}
            </button>
          </p>
        )}
        {operation !== undefined && (
          <p className={css.banner} data-scm-operation={operation}>
            <span>{t(`operation.${operation}`)}</span>
            {canContinue && (
              <button type="button" className={css.bannerAction} disabled={locked} onClick={() => { run([{ kind: 'continueOperation' }]) }}>
                {t('operation.continue')}
              </button>
            )}
            <button type="button" className={css.bannerAction} disabled={locked} onClick={() => { run([{ kind: 'abortOperation' }]) }}>
              {t('operation.abortShort')}
            </button>
          </p>
        )}
        {failure !== undefined && (
          <FailureLine failure={failure} locked={locked} t={t} onDismiss={() => { setFailure(undefined) }}
            onRetry={(operations) => { run(operations) }} onPull={() => { run([{ kind: 'pull' }]) }} onPublish={publish}
            {...openConnectors === undefined ? {} : { onConnectors: openConnectors }} />
        )}
        {line !== undefined && <p className={css.note} data-scm-note>{line}</p>}
        {snapshot?.kind === 'not-a-repository' && (
          <button type="button" className={css.secondaryButton} disabled={locked} data-scm-init onClick={() => { run([{ kind: 'init' }]) }}>
            {t('init')}
          </button>
        )}
        {snapshot?.kind === 'git-missing' && (
          <span className={css.noteActions}>
            <a className={css.link} href={GIT_DOWNLOADS_URL} target="_blank" rel="noreferrer">{t('gitDownload')}</a>
            <button type="button" className={css.secondaryButton} onClick={reload}>{t('checkAgain')}</button>
          </span>
        )}
        {repository !== undefined && count === 0 && <p className={css.note} data-scm-note="clean">{t('clean')}</p>}
        {repository !== undefined && count > 0 && <ScmTree rows={rows} mode={mode} handlers={handlers} t={t} />}
        {repository?.truncated === true && (
          <p className={css.note} data-scm-note="truncated">{t('truncated', { count: String(count) })}</p>
        )}
        {repository !== undefined && (
          <ScmGraph sessionId={sessionId} history={history} t={t}
            revision={`${operations}:${JSON.stringify(repository.head)}:${repository.stashCount}`}
            onOpenCommit={(entry) => { tabActions.openResource(scmCommitAddress({ sessionId, commit: entry.hash })) }} />
        )}
      </div>
      {dialog?.kind === 'trust' && (
        <TrustDialog name={repoName} t={t} onCancel={() => { setDialog(undefined) }} onTrust={() => {
          setDialog(undefined)
          void execute([{ kind: 'trust' }, ...dialog.then], dialog.after)
        }} />
      )}
      {dialog?.kind === 'discard' && <DiscardDialog paths={dialog.paths} t={t} onCancel={() => { setDialog(undefined) }}
        onConfirm={() => {
          setDialog(undefined)
          run([{ kind: 'discard', paths: dialog.paths }])
        }} />}
      {dialog?.kind === 'stageAndCommit' && (
        <ConfirmDialog title={t('stageAll.title')} description={t('stageAll.description')} confirmLabel={t('stageAll.confirm')} t={t}
          onCancel={() => { setDialog(undefined) }}
          onConfirm={() => {
            setDialog(undefined)
            run(dialog.then, dialog.after)
          }} />
      )}
      {dialog?.kind === 'undo' && (
        <ConfirmDialog title={t('undo.title')} description={t('undo.description')} confirmLabel={t('undo.confirm')} t={t}
          onCancel={() => { setDialog(undefined) }}
          onConfirm={() => {
            setDialog(undefined)
            run([{ kind: 'undoLastCommit' }])
          }} />
      )}
      {dialog?.kind === 'branches' && (
        <BranchPicker refs={refList} t={t} onClose={() => { setDialog(undefined) }} onCheckout={checkout} />
      )}
      {dialog?.kind === 'publish' && (
        <PublishDialog branch={dialog.branch} remotes={dialog.remotes} t={t} onCancel={() => { setDialog(undefined) }}
          onPick={(remote) => {
            setDialog(undefined)
            run([{ kind: 'push', input: { publish: { remote, branch: dialog.branch } } }])
          }} />
      )}
    </div>
  )
}

/**
 * The discard confirmation (spec 0006 AC-7): it names how many files change,
 * and when untracked files are among them, that they are deleted for good.
 * @param props - the paths, callbacks and copy.
 * @param props.paths - what would be discarded.
 * @param props.onConfirm - discard.
 * @param props.onCancel - change nothing.
 * @param props.t - namespace-bound translate.
 * @returns the confirmation.
 */
export function DiscardDialog({ paths, onConfirm, onCancel, t }: {
  readonly paths: readonly ScmDiscardTarget[]
  readonly onConfirm: () => void
  readonly onCancel: () => void
  readonly t: T
}): ReactNode {
  const untracked = paths.filter(path => path.untracked).length
  const [first] = paths
  const title = paths.length === 1 && first !== undefined
    ? t('discard.titleOne', { file: splitPath(first.path).name })
    : t('discard.titleMany', { count: String(paths.length) })
  const only = untracked === paths.length
  const description = untracked === 0 ? t('discard.restore')
    : only ? untracked === 1 ? t('discard.deleteOne') : t('discard.deleteOnly', { count: String(untracked) })
      : untracked === 1 ? t('discard.mixedOne') : t('discard.mixed', { count: String(untracked) })
  return (
    <ConfirmDialog title={title} description={description} danger t={t}
      confirmLabel={only ? t('discard.delete') : t('discard.confirm')}
      onCancel={onCancel} onConfirm={onConfirm} />
  )
}
