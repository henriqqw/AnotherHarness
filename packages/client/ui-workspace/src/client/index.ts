/**
 * Workspace plugin, browser half. Two registrations: WorkspaceBrowser fills
 * the sidebar shell's `sidebar.workspaces` hole (the whole browsing region),
 * and WorkspacePicker fills the conversation hero's picker hole
 * (`conversation.hero.workspace` — both hero forms). Both read real Host
 * Workspaces through the global useWorkspaces hook, and each declares its
 * own `single` directory-flow child hole for the composed picker package's
 * client half. WorkspaceBrowser additionally declares the two Session row
 * action lists, and this apply registers the shipped actions — pin, rename,
 * fork, archive — into them the way any client plugin would, each with its
 * own behavior, plus the rename dialog and the row-action notice into
 * `shell.overlay` (see the contract module doc). It also declares two
 * Session-row seats: the leading decoration a row renders only while its own
 * primary state is idle, and the section the row's hover card renders between
 * its relative time and its trailing status line. Export discipline:
 * packages/client/AGENTS.md.
 */
import type {} from '@squidharness/squid-client-product-analytics/client'
import type { Context } from '@squidharness/cordis'
import type { RemoteHostFacts } from '@squidharness/squid-api-remotes/client'
import type { ISessions, SessionForkError } from '@squidharness/squid-api-session-controller/client'
import type {
  IWorkspaces, SessionActivity, WorkspaceArchiveError, WorkspaceSnapshot,
} from '@squidharness/squid-api-workspace-controller/client'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import type { HostObservable, SnapshotSelectorHook } from '@squidharness/squid-client-ui-slots'
import type { SessionId } from '@squidharness/squid-session/types'
// Type-only: pulls the Controller service merges.
import type {} from '@squidharness/squid-api-session-controller/client'
import type {} from '@squidharness/squid-api-workspace-controller/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@squidharness/squid-client-locale/client'
// Type-only: pulls the SlotRegistry service merge (ctx.slots).
import type {} from '@squidharness/squid-client-ui-renderer/client'
import type {} from '@squidharness/squid-client-ui-layout/client'
// Type-only: pulls the Session root standard-hook merge.
import type {} from '@squidharness/squid-client-ui-session/client'
import {
  menuOpenStateFactory, type ArchiveSessionInjected, type DeleteSessionInjected, type ForkSessionInjected,
  type PinSessionInjected, type RenameSessionInjected, type RowToast, type RowToastInjected,
  type RowToastState, type SessionArchiveConfirmInjected, type SessionArchiveConfirmRequest,
  type SessionDeleteConfirmInjected, type SessionDeleteConfirmRequest, type SessionRenameDialogInjected,
  type SessionTabBarInjected, type CommandPaletteFiles, type CommandPaletteInjected, type CommandPaletteState,
  type SessionDrafts, type WorkspaceBrowserInjected, type WorkspacePickerInjected,
} from './contract/slots.ts'
import { createWorkspaceShortcutControls, installWorkspaceShortcuts } from './shortcuts.ts'
import { UiWorkspaceService } from './navigation.ts'
import { createWorkspaceViewStore } from './stores.ts'
import { WorkspaceBrowser } from './rows/WorkspaceBrowser.tsx'
import { ArchiveSessionMenuItem, ArchiveSessionRowButton, SessionArchiveConfirmDialog } from './session-actions/ArchiveSession.tsx'
import { derive } from './session-actions/derived.ts'
import { DeleteSessionMenuItem, SessionDeleteConfirmDialog } from './session-actions/DeleteSession.tsx'
import { ForkSessionMenuItem } from './session-actions/ForkSession.tsx'
import { PinSessionMenuItem, PinSessionRowButton } from './session-actions/PinSession.tsx'
import { RenameSessionMenuItem, SessionRenameDialog } from './session-actions/RenameSession.tsx'
import { RowActionToast } from './session-actions/RowActionToast.tsx'
import { WorkspacePicker } from './WorkspacePicker.tsx'
import { githubResult } from './github/github-text.ts'
import { SessionTabBar } from './tabs/SessionTabBar.tsx'
import { SplitConversation, SplitSessionSeat, type SplitSessionSeatInjected } from './split/SplitSessionSeat.tsx'
import { SplitDropOverlay, type SplitDropOverlayInjected } from './split/SplitDropOverlay.tsx'
import { OpenToSideMenuItem, type OpenToSideInjected } from './split/OpenToSideMenuItem.tsx'
import { CommandPalette } from './palette/CommandPalette.tsx'
import { NotificationSettingsRow, type NotificationSettingsRowInjected } from './NotificationSettingsRow.tsx'
import {
  createNotificationSettings, installCompletionNotifications, notificationEnvironment, requestNotificationPermission,
} from './notifications.ts'
import { fileAddressFor } from '@squidharness/squid-util-workspace-path'
import { writeClipboard } from '@squidharness/squid-client-ui-primitives'
import { en, zh, type WorkspaceKey } from './locales.ts'

export type { StartSessionOptions, UiWorkspace } from './navigation.ts'
export type {
  DirectoryFlowOwnerProps, DirectoryFlowSlotName, DirectoryPickingHooks, DirectoryPickingInjected,
  MenuOpenState, RowToast, SessionRenameTarget, SessionRowOwnerProps, UseMenuOpenState, WorkspaceBrowserInjected,
  SessionRowScheduleOwnerProps,
  WorkspaceBrowserProps,
  WorkspacePickerInjected, WorkspacePickerProps,
} from './contract/slots.ts'
export type { WorkspaceKey } from './locales.ts'

declare module '@squidharness/squid-client-ui-slots' {
  interface GlobalStandardProps {
    /** Selector hook over the pure Workspace Controller snapshot. */
    useWorkspaces: SnapshotSelectorHook<WorkspaceSnapshot>
  }

  interface LocaleNamespaceMap {
    /** The workspace browsing region and pick/create flow copy. */
    workspace: WorkspaceKey
  }
}

declare module '@squidharness/squid-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    workspaceOperation: unknown
    /** Command palette file lookup in the current Session's Workspace (specs/client/0008). */
    commandPalette: unknown
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'workspace'

/**
 * Required services (cordis fiber inject). The target slots are declared by
 * the ui-sidebar / ui-conversation applies, whose activation order relative
 * to this one is NOT constrained: squid.client.inject edges are informational
 * (loading/prefetch metadata, never apply sequencing) and neither owner
 * provides a waitable service. apply therefore depends on each slot
 * declaration through `slots.inject()` instead of assuming order.
 */
export const inject = [
  'slots', 'sessions', 'workspaces', 'locale', 'remote', 'remote.directoryPicker', 'layout', 'shortcuts',
]

/**
 * Register the browser and picker once their slot declarations are on the
 * ledger. Inject factories return plain callbacks; data reads use the
 * framework's global hooks.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const sessions = ctx.get('sessions') as ISessions
  const workspaces = ctx.get('workspaces') as IWorkspaces
  // One viewing-store instance, created here as ui-layout does for its layout
  // store: the browser declares the handle, and the UiWorkspace service writes
  // view order through the same instance the renderer hands the browser.
  const viewHandle = createWorkspaceViewStore()
  const viewInstance = viewHandle.create()
  const viewStore: typeof viewHandle = { ...viewHandle, create: () => viewInstance }
  const rowToast = createSnapshotStore<RowToastState | null>(null)
  let toastSeq = 0
  const notify = (toast: RowToast): void => { rowToast.set({ ...toast, seq: ++toastSeq }) }
  const uiWorkspace = new UiWorkspaceService(
    ctx, ctx.remote.directoryPicker, workspaces, sessions, viewInstance.actions, notify,
  )
  ctx.slots.provideRoot({ hooks: { workspaces: workspaces.list } })
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-workspace: dictionaries')
  const shortcutControls = createWorkspaceShortcutControls()

  const searchSessions: WorkspaceBrowserInjected['searchSessions'] = async (query, signal) => {
    const result = await sessions.search(query, signal)
    if (!result.ok) throw new Error(result.error.message)
    return result.value
  }

  // Stable per-surface occupancy sources (the renderer's hook cache keys by
  // source identity): true while the surface's directory-flow hole is filled.
  const flowSource = (hole: 'sidebar.workspaces.directoryFlow' | 'conversation.hero.workspace.directoryFlow'): HostObservable<boolean> => ({
    getSnapshot: () => ctx.slots.entries(hole).length > 0,
    subscribe: listener => ctx.slots.subscribe(hole, listener),
  })
  const browserFlowSource = flowSource('sidebar.workspaces.directoryFlow')
  // Unsent drafts (specs/client/0010) are relayed from the conversation
  // plugin's read-only index while it is present; without it nothing is a draft.
  const drafts = createSnapshotStore<SessionDrafts>({})
  ctx.inject(['conversation'], (scope) => {
    const source = scope.conversation.drafts
    drafts.set(source.getSnapshot())
    const unsubscribe = source.subscribe(() => { drafts.set(source.getSnapshot()) })
    scope.effect(() => () => {
      unsubscribe()
      drafts.set({})
    }, 'ui-workspace: draft relay')
  })
  const hostInfo: HostObservable<RemoteHostFacts> = {
    getSnapshot: () => ctx.remote.$host,
    subscribe: listener => ctx.on('connection/reset', listener),
  }
  const pickerFlowSource = flowSource('conversation.hero.workspace.directoryFlow')
  const openSession: WorkspaceBrowserInjected['open'] = (sessionId) => {
    uiWorkspace.openSession(sessionId)
  }
  // Registry-global sets as Sets, rebuilt only when the Workspace snapshot changes.
  const pinnedSet = derive(workspaces.list, snapshot => new Set<SessionId>(snapshot.pinnedSessionIds))
  const archivedSet = derive(workspaces.list, snapshot => new Set<SessionId>(snapshot.archivedSessionIds))
  // Plugin-private facts the row actions and their overlay surfaces share:
  // the pending rename request and the notice on display. Each business
  // writes through its own injected callback and the surface reads through
  // its bound hook.
  const renameRequest = derive(shortcutControls.state, state => state.renameTarget)
  const archiveRequest = createSnapshotStore<SessionArchiveConfirmRequest | null>(null)
  const deleteRequest = createSnapshotStore<SessionDeleteConfirmRequest | null>(null)
  const requestSessionRename = shortcutControls.rename
  const unarchiveSession = (sessionId: SessionId): void => {
    uiWorkspace.unarchiveSession(sessionId).catch((reason: unknown) => {
      console.warn('session unarchive rejected:', reason)
    })
  }
  const renameSession: SessionRenameDialogInjected['renameSession'] = async (sessionId, title) => {
    const result = await sessions.using(
      sessionId,
      { source: 'workspaceOperation' },
      reference => reference.binding.session.rename(title),
    )
    if (!result.ok) throw new Error(result.error.message)
  }
  const openToSideInjected = (): OpenToSideInjected => ({
    hooks: { split: uiWorkspace.split, archived: archivedSet },
    canOpenToSide: sessionId => uiWorkspace.canOpenToSide(sessionId),
    openToSide: (sessionId) => { uiWorkspace.openToSide(sessionId) },
  })
  const pinInjected = (): PinSessionInjected => ({
    hooks: { pinned: pinnedSet, archived: archivedSet },
    // Pin failures surface as a notice: nothing else on the surface moves, so
    // a silent failure would read as a dead action.
    pinSession: (sessionId) => {
      uiWorkspace.pinSession(sessionId).catch(() => { notify({ kind: 'pinFailed' }) })
    },
    unpinSession: (sessionId) => {
      uiWorkspace.unpinSession(sessionId).catch(() => { notify({ kind: 'unpinFailed' }) })
    },
  })
  const archiveInjected = (): ArchiveSessionInjected => ({
    hooks: { archived: archivedSet },
    // Archive preserves the log and the account position, so a quiet Session
    // needs no confirmation; the notice offers undo and the archived filter.
    // The Host's refusal for running work is the one case that asks first:
    // the confirmation names that work and offers to stop it.
    archiveSession: (sessionId) => {
      uiWorkspace.archiveSession(sessionId).then(() => {
        notify({ kind: 'archived', sessionId })
      }).catch((reason: unknown) => {
        const activity = activeSessionRefusal(reason)
        if (activity === undefined) {
          console.warn('session archive rejected:', reason)
          return
        }
        const displayTitle = sessions.list.getSnapshot().byId[sessionId]?.displayTitle ?? sessionId
        archiveRequest.set({ sessionId, displayTitle, activity })
      })
    },
    unarchiveSession,
  })
  // Command palette (specs/client/0008). Files join only when the Host's file
  // lookup and the right sidebar that previews them are both present.
  const paletteState = createSnapshotStore<CommandPaletteState>({ open: false })
  const paletteFiles = createSnapshotStore<CommandPaletteFiles | null>(null)
  ctx.inject(['sidebarRight', 'remote.fileReferences'], (child) => {
    const sidebar = child.get('sidebarRight') as { openResource(address: string): void }
    paletteFiles.set({
      list: (sessionId, query, signal) => sessions.using(sessionId, { source: 'commandPalette', signal }, async (reference) => {
        if (reference.binding.session.getSnapshot().openState !== 'open') return []
        const result = await child.remote.fileReferences.list(sessionId, query, signal)
        return result.ok ? result.value.filter(candidate => candidate.kind === 'file').map(candidate => candidate.path) : []
      }),
      open: (sessionId, path) => {
        sidebar.openResource(fileAddressFor(sessionId, sessions.list.getSnapshot().byId[sessionId]?.cwd, path))
      },
    })
    child.effect(() => () => { paletteFiles.set(null) }, 'ui-workspace: palette files')
  })
  const paletteInjected = (): CommandPaletteInjected => ({
    close: () => { paletteState.set({ open: false }) },
    openSession,
    startSessionIn: (workspaceId) => { uiWorkspace.startSession(workspaceId) },
    resolveCommand: (id, target) => ctx.shortcuts.resolve(id, { source: 'menu', region: 'page', modal: null, target }),
    hooks: { palette: paletteState, tabs: uiWorkspace.tabs, shortcuts: ctx.shortcuts.catalog, files: paletteFiles },
  })
  ctx.slots.inject('shell.overlay', () => ctx.slots.register(
    { name: 'shell.overlay', id: 'workspace.command-palette', locale: NS, inject: paletteInjected },
    CommandPalette,
  ))
  installWorkspaceShortcuts(ctx, uiWorkspace, shortcutControls, archiveInjected().archiveSession, () => {
    paletteState.set({ open: !paletteState.getSnapshot().open })
  })
  const archiveConfirmInjected = (): SessionArchiveConfirmInjected => ({
    hooks: { archiveRequest },
    settleSessionArchive: () => { archiveRequest.set(null) },
    stopAndArchiveSession: async (sessionId) => {
      await uiWorkspace.archiveSession(sessionId, { stopActivity: true })
      notify({ kind: 'stoppedAndArchived', sessionId })
    },
  })
  const forkInjected = (): ForkSessionInjected => ({
    forkSession: (sessionId) => {
      uiWorkspace.forkSession(sessionId, (childId) => {
        ctx.get('productAnalytics')?.track('branch_session_click', { session_id: childId, parent_session_id: sessionId, click_position: 'sidebar' })
      }, { allowMigration: false }).catch((error: unknown) => {
        if (error instanceof Error && error.name === 'SessionForkError'
          && (error as SessionForkError).rpcError.code === 'session/migration-required') {
          notify({ kind: 'forkRequiresOpen', sessionId })
        }
      })
    },
  })
  const deleteInjected = (): DeleteSessionInjected => ({
    requestSessionDelete: (sessionId) => {
      const displayTitle = sessions.list.getSnapshot().byId[sessionId]?.displayTitle ?? sessionId
      deleteRequest.set({ sessionId, displayTitle })
    },
  })
  const deleteConfirmInjected = (): SessionDeleteConfirmInjected => ({
    hooks: { deleteRequest },
    settleSessionDelete: () => { deleteRequest.set(null) },
    deleteSession: sessionId => uiWorkspace.deleteSession(sessionId),
  })
  const renameInjected = (): RenameSessionInjected => ({ requestSessionRename })
  const renameDialogInjected = (): SessionRenameDialogInjected => ({
    hooks: { renameRequest },
    settleSessionRename: shortcutControls.closeRename,
    renameSession,
  })
  // Completion notifications (specs/client/0009): off by default, local only.
  const notificationSettings = createNotificationSettings()
  const notificationEnv = notificationEnvironment(globalThis)
  const setNotificationsEnabled = async (enabled: boolean): Promise<boolean> => {
    const accepted = enabled && await requestNotificationPermission(notificationEnv)
    notificationSettings.set({ ...notificationSettings.getSnapshot(), enabled: accepted })
    return accepted
  }
  const tNotifications = ctx.locale.bind(NS)
  installCompletionNotifications(ctx, {
    sessions,
    workspaces,
    settings: notificationSettings,
    environment: notificationEnv,
    muted: () => viewInstance.getSnapshot().mutedWorkspaces ?? [],
    open: (sessionId) => { uiWorkspace.openSession(sessionId) },
    hint: () => { notify({ kind: 'notificationsHint' }) },
    t: tNotifications,
  })
  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item',
    id: 'completion-notifications',
    order: 20,
    section: 'sessions',
    locale: NS,
    search: () => [
      { anchor: 'completion-notifications', label: tNotifications('notifications.enabled') },
      { anchor: 'completion-notifications', label: tNotifications('notifications.sound') },
    ],
    inject: (): NotificationSettingsRowInjected => ({
      hooks: { notificationSettings },
      setNotificationsEnabled,
      setNotificationSound: (sound) => { notificationSettings.set({ ...notificationSettings.getSnapshot(), sound }) },
    }),
  }, NotificationSettingsRow))
  const rowToastInjected = (): RowToastInjected => ({
    enableNotifications: () => { void setNotificationsEnabled(true) },
    hooks: { toast: rowToast },
    dismissToast: () => { rowToast.set(null) },
    undoArchive: unarchiveSession,
    showArchived: () => { viewInstance.actions.setArchivedFilter('show') },
    openForkSource: (sessionId) => {
      if (workspaces.list.getSnapshot().archivedSessionIds.includes(sessionId)) {
        notify({ kind: 'archivedNotOpenable' })
        return
      }
      openSession(sessionId)
    },
  })
  const browserInjected = (): WorkspaceBrowserInjected => ({
    // Explicit group actions keep their target; unscoped New Session inherits
    // the current Session Workspace before the recent-Workspace fallback.
    startSession: (workspaceId, options) => { uiWorkspace.startSession(workspaceId, options) },
    open: openSession,
    searchSessions,
    searchResultLimit: sessions.searchResultLimit,
    requestSessionRename,
    requestSessionsDelete: (sessionIds) => {
      const byId = sessions.list.getSnapshot().byId
      const batch = sessionIds.map(sessionId => ({ sessionId, displayTitle: byId[sessionId]?.displayTitle ?? sessionId }))
      const [first] = batch
      if (first !== undefined) deleteRequest.set({ ...first, ...batch.length > 1 ? { batch } : {} })
    },
    notifyArchivedNotOpenable: () => { notify({ kind: 'archivedNotOpenable' }) },
    renameWorkspace: async (workspaceId, title) => { await workspaces.rename(workspaceId, title) },
    deleteWorkspace: async (workspaceId) => { await workspaces.delete(workspaceId) },
    insertWorkspaceBefore: async (workspaceId, beforeWorkspaceId) => {
      await workspaces.insertBefore(workspaceId, beforeWorkspaceId)
    },
    unarchiveSession: async (sessionId) => { await uiWorkspace.unarchiveSession(sessionId) },
    createWorkspace: input => workspaces.create(input),
    fetchIssue: (workspaceId, url, signal) => githubResult(workspaces.fetchIssue(workspaceId, url, signal)),
    lookupPullRequest: (workspaceId, signal) => githubResult(workspaces.lookupPullRequest(workspaceId, signal)),
    requestSearch: shortcutControls.search,
    requestAddWorkspace: shortcutControls.add,
    closeAddWorkspace: shortcutControls.closeAdd,
    setDirectoryBusy: shortcutControls.directoryBusy,
    dismissForkError: shortcutControls.dismissForkError,
    hooks: {
      directoryFlow: browserFlowSource, hostInfo, workspaceShortcuts: shortcutControls.state, shortcuts: ctx.shortcuts.catalog, drafts,
    },
  })
  const pickerInjected = (): WorkspacePickerInjected => ({
    createWorkspace: input => workspaces.create(input),
    hooks: { directoryFlow: pickerFlowSource },
  })
  // Each registration declares its owned children in the same call; slot
  // injection follows both the owner and declaration HMR lifetimes.
  ctx.slots.inject('sidebar.workspaces', () => ctx.slots.register(
    {
      name: 'sidebar.workspaces',
      children: {
        'sidebar.workspaces.directoryFlow': { kind: 'single', scope: 'root' },
        // Every row entry reads the menu's open state through a hook bound
        // from the row's render occurrence (the owner passes the state pair
        // as hookContext).
        'sidebar.workspaces.session.menu.item': {
          kind: 'list', scope: 'root', inject: { hooks: { menuOpenState: menuOpenStateFactory, shortcuts: ctx.shortcuts.catalog } },
        },
        'sidebar.workspaces.session.row.action': { kind: 'list', scope: 'root' },
        'sidebar.session.row.leading': { kind: 'list', scope: 'root' },
        'sidebar.session.row.hover': { kind: 'list', scope: 'root' },
      },
      store: viewStore,
      inject: browserInjected,
      locale: NS,
    },
    WorkspaceBrowser,
  ))
  // The shipped row actions take the same route as a plugin's: `slots.inject`
  // waits for the browser registration above to declare each list, and the
  // entries leave with it. Orders step by 100 so a plugin entry can land
  // between them.
  ctx.slots.inject('sidebar.workspaces.session.menu.item', function* () {
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'pin', order: 100, locale: NS, inject: pinInjected }, PinSessionMenuItem)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'rename', order: 200, locale: NS, inject: renameInjected }, RenameSessionMenuItem)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'fork', order: 300, locale: NS, inject: forkInjected }, ForkSessionMenuItem)
    yield ctx.slots.register({
      name: 'sidebar.workspaces.session.menu.item', id: 'openToSide', order: 350, locale: NS, inject: openToSideInjected,
    }, OpenToSideMenuItem)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'archive', order: 400, locale: NS, inject: archiveInjected }, ArchiveSessionMenuItem)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'delete', order: 500, locale: NS, inject: deleteInjected }, DeleteSessionMenuItem)
  })
  ctx.slots.inject('sidebar.workspaces.session.row.action', function* () {
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.row.action', id: 'archive', order: 100, locale: NS, inject: archiveInjected }, ArchiveSessionRowButton)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.row.action', id: 'pin', order: 200, locale: NS, inject: pinInjected }, PinSessionRowButton)
  })
  // The surfaces the actions raise live in the frame-wide layer: they must
  // outlive the row menu the action sat in.
  ctx.slots.inject('shell.overlay', function* () {
    yield ctx.slots.register({
      name: 'shell.overlay', id: 'workspace.session-rename', locale: NS, inject: renameDialogInjected,
    }, SessionRenameDialog)
    yield ctx.slots.register({
      name: 'shell.overlay', id: 'workspace.session-archive', locale: NS, inject: archiveConfirmInjected,
    }, SessionArchiveConfirmDialog)
    yield ctx.slots.register({
      name: 'shell.overlay', id: 'workspace.session-delete', locale: NS, inject: deleteConfirmInjected,
    }, SessionDeleteConfirmDialog)
    // The toast shares the browser's viewing store: it reads the archived
    // filter to drop the archived notice's filter action once rows are visible.
    yield ctx.slots.register({
      name: 'shell.overlay', id: 'workspace.row-toast', locale: NS, store: viewStore, inject: rowToastInjected,
    }, RowActionToast)
  })
  // Open Session tabs across the centre column (specs/client/0013).
  const tabsInjected = (): SessionTabBarInjected => ({
    activate: openSession,
    close: (sessionId) => { uiWorkspace.closeTab(sessionId) },
    closeMany: (sessionId, scope) => { uiWorkspace.closeTabs(sessionId, scope) },
    move: (sessionId, index) => { uiWorkspace.moveTab(sessionId, index) },
    setPinned: (sessionId, pinned) => { uiWorkspace.setTabPinned(sessionId, pinned) },
    startSession: () => { uiWorkspace.startSession() },
    copyId: (sessionId) => { void writeClipboard(sessionId) },
    canOpenToSide: sessionId => uiWorkspace.canOpenToSide(sessionId),
    openToSide: (sessionId) => { uiWorkspace.openToSide(sessionId) },
    hooks: { tabs: uiWorkspace.tabs, split: uiWorkspace.split, drafts },
  })
  ctx.slots.inject('shell.tabs', () => ctx.slots.register(
    { name: 'shell.tabs', locale: NS, inject: tabsInjected },
    SessionTabBar,
  ))
  // Split view (specs/client/0011, specs/client/0014): the panes beside the
  // main one, their Conversation, and the drop zones a Session drag shows.
  ctx.slots.inject('main.secondary', function* () {
    yield ctx.slots.register({
      name: 'main.secondary',
      locale: NS,
      children: { 'main.secondary.conversation': { kind: 'single', scope: 'session' } },
      inject: (): SplitSessionSeatInjected => ({
        hooks: { split: uiWorkspace.split },
        closePane: (pane) => { uiWorkspace.closePane(pane) },
        focusPane: (pane) => { uiWorkspace.focusPane(pane) },
        setSplitSizes: (sizes) => { uiWorkspace.setSplitSizes(sizes) },
        minRatio: ctx.layout.mainSplitLimits.minRatio,
      }),
    }, SplitSessionSeat)
    yield ctx.slots.register({ name: 'main.secondary.conversation' }, SplitConversation)
  })
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'workspace.split-drop',
    locale: NS,
    inject: (): SplitDropOverlayInjected => ({
      hooks: { split: uiWorkspace.split, frame: ctx.layout.mainSplit },
      openToSide: (sessionId, pane) => { uiWorkspace.openToSide(sessionId, pane) },
      showInPane: (sessionId, pane) => { uiWorkspace.showInPane(sessionId, pane) },
    }),
  }, SplitDropOverlay))
  ctx.slots.inject('conversation.hero.workspace', () => ctx.slots.register(
    {
      name: 'conversation.hero.workspace',
      children: { 'conversation.hero.workspace.directoryFlow': { kind: 'single', scope: 'root' } },
      inject: pickerInjected,
      locale: NS,
    },
    WorkspacePicker,
  ))
}

/**
 * The activity a Host `workspace/session-active` refusal reported, or nothing
 * for any other failure. The class identity check goes by name: client plugin
 * bundles do not share error-class identity.
 */
function activeSessionRefusal(reason: unknown): readonly SessionActivity[] | undefined {
  if (!(reason instanceof Error) || reason.name !== 'WorkspaceArchiveError') return undefined
  const { rpcError } = reason as WorkspaceArchiveError
  return rpcError.code === 'workspace/session-active' ? rpcError.details.activity : undefined
}
