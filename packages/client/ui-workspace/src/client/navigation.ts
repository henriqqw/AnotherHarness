/** Workspace archive and directory UI capability. */

import { Service, type Context } from '@squidharness/cordis'
import type { ClientRemote, DirectoryListing, DirectoryPlaces, RemoteFailure } from '@squidharness/squid-api-remotes/client'
import type {
  ISessions,
  SessionCreateError,
  SessionBinding,
  SessionReference,
  SessionTarget,
  SessionListState,
} from '@squidharness/squid-api-session-controller/client'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import type { SubagentAddress } from '@squidharness/squid-subagent/client'
import type {
  IWorkspaces, WorkspaceId, WorkspaceSnapshot, WorkspaceView,
} from '@squidharness/squid-api-workspace-controller/client'
import type { SessionId } from '@squidharness/squid-session/types'
import type { MainSplitInfo, MainSplitSide } from '@squidharness/squid-client-ui-layout/client'
import type { DraftInitializationOptions } from '@squidharness/squid-client-ui-conversation/client'
import type { RowToast } from './contract/slots.ts'
import { pinOrderAccounts, pinOrderSource } from './pin-order.ts'
import {
  closeTab, closeTabs, EMPTY_TABS, moveTab, openTab, popClosedTab, pruneTabs, restoreTabs, setTabPinned,
  type SessionTabsState,
} from './tabs.ts'
import type { WorkspaceViewStoreActions } from './stores.ts'

interface MainSelection {
  readonly sessionId?: SessionId
  readonly subagentAddress?: SubagentAddress
}

/** The live split view (specs/client/0011): the second visible Session and the focused side. */
export interface SessionSplitView {
  /** Second Session, retained with the `splitView` source; absent while the main area shows one column. */
  readonly reference: SessionReference | undefined
  /** Side holding focus; the active tab, shortcuts and navigation follow it. */
  readonly focused: MainSplitSide
}

/** Split view kept in browser storage so a reload brings it back. */
interface SavedSplit {
  readonly secondary?: SessionId | undefined
  readonly focused: MainSplitSide
  readonly ratio: number
}

/** Browser storage key of the split view. */
export const SPLIT_STORAGE_KEY = 'squid.sessions.split.v1'

/** Optional content preparation for the resolved target Session. */
export type StartSessionOptions = DraftInitializationOptions

/** Workspace archive and directory operations consumed by Client UI domains. */
export interface UiWorkspace {
  /**
   * Select a Session and show its Conversation as one UI navigation action.
   * @param target - known Session identity or durable direct-parent subagent address to display.
   */
  openSession(target: SessionTarget): void
  /**
   * Connect a Workspace and open its Session unless a later navigation supersedes it.
   * @param workspaceId - target Workspace.
   * @param beforeOpen - optional synchronous preparation for the selected Session,
   * skipped after supersession; a throw aborts the open and releases the retained reference.
   * @returns completion; a superseded request may create a Session but does not open it.
   * @throws on failure; a refused creation is also shown through the Workspace
   * notice unless a later navigation or disposal superseded the request.
   */
  openWorkspace(workspaceId: WorkspaceId, beforeOpen?: (sessionId: SessionId) => void): Promise<void>
  /**
   * Fork a Session without changing the current selection.
   * @param sessionId - source Session.
   * @param onCreated - observer before the optional child-title update.
   * @param options - optional permission to start source migration; omission preserves the Host default.
   * @returns the child SessionId after creation and inherited-title increment.
   */
  forkSession(
    sessionId: SessionId,
    onCreated?: (childId: SessionId) => void,
    options?: Pick<Parameters<ISessions['fork']>[0], 'allowMigration'>,
  ): Promise<SessionId>
  /**
   * Resolve the reusable or newly created blank Session for a Workspace.
   * @param workspaceId - target Workspace.
   * @returns a Session already addressable through the Session Controller.
   */
  connectWorkspace(workspaceId: WorkspaceId): Promise<SessionId>
  /**
   * Create a fresh Session, or reuse a blank when preparing an explicit draft. A creation the Host
   * refuses is shown through the Workspace notice and leaves the selection as it was.
   * @param workspaceId - explicit target; absent inherits the current or most recent Workspace.
   * @param options - initial content; existing text or attachments are preserved unless clearPreviousDraft is true.
   */
  startSession(workspaceId?: WorkspaceId, options?: StartSessionOptions): void
  /**
   * Archive a Session and clear it when it is the current selection.
   * @param sessionId - Session to archive.
   * @param options - `stopActivity` asks the Host to stop the Session's running work instead of refusing.
   */
  archiveSession(sessionId: SessionId, options?: { readonly stopActivity?: boolean }): Promise<void>
  /**
   * Unarchive a Session, restoring it to its recorded Workspace position.
   * @param sessionId - Session to unarchive.
   */
  unarchiveSession(sessionId: SessionId): Promise<void>
  /**
   * Permanently delete a Session and clear it when it is the current selection.
   * @param sessionId - Session to delete.
   * @throws the Host refusal, for example while the Session runs.
   */
  deleteSession(sessionId: SessionId): Promise<void>
  /**
   * Pin a Session on the Host, then lead it in its accounts' saved orders
   * (its Workspace group or Ungrouped, and the flat list). The order write
   * reads the memberships current at completion, so reorders that landed
   * while the Host call was pending keep their positions.
   * @param sessionId - Session to pin.
   */
  pinSession(sessionId: SessionId): Promise<void>
  /**
   * Unpin a Session on the Host; saved positions stay as they are.
   * @param sessionId - Session to unpin.
   */
  unpinSession(sessionId: SessionId): Promise<void>
  /**
   * Open the Host-native directory picker.
   * @returns the selected directory, or null when cancelled.
   */
  pickDirectory(): Promise<string | null>
  /**
   * List one Host directory level.
   * @param path - directory path; absent selects the Host home.
   * @param signal - cancellation for a superseded scan.
   * @returns directory entries and breadcrumb ancestry.
   */
  listDirectory(path?: string, signal?: AbortSignal): Promise<DirectoryListing>
  /**
   * Discover the Host's roots for the browse dialog's sidebar.
   * @param signal - cancellation when the dialog closes.
   * @returns the Host kind and its places.
   */
  listPlaces(signal?: AbortSignal): Promise<DirectoryPlaces>
  /**
   * Create a child directory.
   * @param path - existing parent directory.
   * @param name - child directory name.
   * @returns created absolute path.
   */
  createDirectory(path: string, name: string): Promise<string>
  /** Open Session tabs shown above the main panel (specs/client/0013). */
  readonly tabs: { getSnapshot(): SessionTabsState; subscribe(listener: () => void): () => void }
  /**
   * Close a tab. Closing the active tab activates its right neighbor, else its
   * left one; closing the last tab starts a new Session.
   * @param sessionId - tab to close.
   */
  closeTab(sessionId: SessionId): void
  /**
   * Close the other tabs or the tabs to the right of one tab.
   * @param sessionId - tab that stays open; it becomes active when the active tab closes.
   * @param scope - which tabs close.
   */
  closeTabs(sessionId: SessionId, scope: 'others' | 'right'): void
  /** Reopen the most recently closed tab that still exists. */
  reopenClosedTab(): void
  /**
   * Move a tab within its pinned or unpinned group.
   * @param sessionId - tab to move.
   * @param index - target position.
   */
  moveTab(sessionId: SessionId, index: number): void
  /**
   * Pin or unpin a tab.
   * @param sessionId - open tab.
   * @param pinned - target state.
   */
  setTabPinned(sessionId: SessionId, pinned: boolean): void
  /** Live split view (specs/client/0011). */
  readonly split: { getSnapshot(): SessionSplitView; subscribe(listener: () => void): () => void }
  /**
   * Whether a Session can open beside the main one now: the frame is wide
   * enough and the Session is not already the main or second Session.
   * @param sessionId - candidate Session.
   */
  canOpenToSide(sessionId: SessionId): boolean
  /**
   * Show a Session beside the main one and focus it; replaces an earlier second Session.
   * @param sessionId - Session to open; its tab opens too.
   */
  openToSide(sessionId: SessionId): void
  /** Close the second Session; its tab stays open and the main area returns to one column. */
  closeSplit(): void
}

declare module '@squidharness/cordis' {
  interface Context {
    /** Cross-Controller Workspace navigation and directory UI capability. */
    uiWorkspace: UiWorkspace
  }
}

/** Structured directory failure exposed to directory UI consumers. */
export class DirectoryBrowseError extends Error {
  override readonly name = 'DirectoryBrowseError'

  /** @param rpcError - Host directory business failure. */
  constructor(readonly rpcError: RemoteFailure) {
    super(`directory browse failed: ${rpcError.code}: ${rpcError.message}`)
  }
}

/** Implements Workspace archive and directory UI operations. */
class UiWorkspaceService extends Service implements UiWorkspace {
  private readonly connecting = new Map<WorkspaceId, Promise<SessionId>>()
  private readonly lifetime = new AbortController()
  private readonly selection = createSnapshotStore<MainSelection>(
    {}, { persist: { name: 'squid.sessions.current' } },
  )
  private mainReference: SessionReference | undefined
  private readonly tabStore = createSnapshotStore<SessionTabsState>(EMPTY_TABS, { persist: { name: 'squid.sessions.tabs.v1' } })
  readonly tabs: UiWorkspace['tabs'] = this.tabStore
  private readonly savedSplit = createSnapshotStore<SavedSplit>(
    { focused: 'primary', ratio: 0.5 }, { persist: { name: SPLIT_STORAGE_KEY } },
  )
  private readonly splitStore = createSnapshotStore<SessionSplitView>({ reference: undefined, focused: 'primary' })
  readonly split: UiWorkspace['split'] = this.splitStore
  private stopSplitWatch: (() => void) | undefined

  /**
   * @param ctx - Client root Context.
   * @param directoryPicker - the directory-picking Remote namespace.
   * @param workspaces - pure Workspace Controller.
   * @param sessions - pure Session Controller.
   * @param view - the browser's viewing-store write set (one instance shared with its registration).
   * @param notify - show one notice through the Workspace notice channel.
   */
  constructor(
    ctx: Context,
    private readonly directoryPicker: ClientRemote['directoryPicker'],
    private readonly workspaces: IWorkspaces,
    private readonly sessions: ISessions,
    private readonly view: Pick<WorkspaceViewStoreActions, 'pinSessionOrder'>,
    private readonly notify: (toast: RowToast) => void,
  ) {
    super(ctx, 'uiWorkspace')
    this.tabStore.set(restoreTabs(this.tabStore.getSnapshot()))
    ctx.effect(() => {
      const stop = this.watchNavigation()
      return () => {
        stop()
        this.lifetime.abort()
        const reference = this.mainReference
        this.mainReference = undefined
        reference?.release()
        this.detachSplit()?.release()
      }
    }, 'ui-workspace: Workspace navigation policy')
  }

  connectWorkspace(workspaceId: WorkspaceId): Promise<SessionId> {
    return this.connectBlank(workspaceId, true)
  }

  private async connectBlank(workspaceId: WorkspaceId, reuse: boolean): Promise<SessionId> {
    const workspace = this.workspaces.list.getSnapshot().items
      .find(item => item.workspaceId === workspaceId)
    if (workspace === undefined) {
      throw new Error(`uiWorkspace.connectWorkspace: unknown workspace ${workspaceId}`)
    }
    if (!reuse) return this.sessions.create({ workspaceId })
    const inflight = this.connecting.get(workspaceId)
    if (inflight !== undefined) return inflight

    const attempt = this.reuseOrCreateBlank(workspace)
      .finally(() => { this.connecting.delete(workspaceId) })
    this.connecting.set(workspaceId, attempt)
    return attempt
  }

  private reuseOrCreateBlank(workspace: WorkspaceView): Promise<SessionId> {
    const archived = this.workspaces.list.getSnapshot().archivedSessionIds
    const sessions = this.sessions.list.getSnapshot()
    for (const id of sessions.ids) {
      const summary = sessions.byId[id]
      if (summary === undefined || !summary.blank || summary.cwd !== workspace.path
        || !workspace.sessionIds.includes(id) || archived.includes(id)) continue
      return this.reuseBlank(workspace.workspaceId, id)
    }
    return this.sessions.create({ workspaceId: workspace.workspaceId })
  }

  private async reuseBlank(workspaceId: WorkspaceId, sessionId: SessionId): Promise<SessionId> {
    try {
      return await this.sessions.create({ workspaceId, sessionId })
    } catch (error: unknown) {
      if (sessionCreateErrorOf(error)?.rpcError.code !== 'session/writer-held') throw error
      return this.sessions.create({ workspaceId })
    }
  }

  openSession(target: SessionTarget): void {
    const secondary = this.splitStore.getSnapshot().reference
    if (secondary !== undefined && typeof target === 'string') {
      // With a split, navigation lands on the focused side; a Session already
      // on screen only takes focus.
      if (target === secondary.sessionId) {
        this.ctx.layout.focusMainSplit('secondary')
        this.ctx.layout.selectPanel(null)
        return
      }
      if (target === this.mainReference?.sessionId) {
        this.ctx.layout.focusMainSplit('primary')
      } else if (this.splitStore.getSnapshot().focused === 'secondary') {
        this.replaceSecondary(target)
        this.ctx.layout.selectPanel(null)
        return
      }
    }
    this.replaceMain(target, this.lifetime.signal, 'reveal')
  }

  canOpenToSide(sessionId: SessionId): boolean {
    return this.ctx.layout.mainSplit.getSnapshot().available
      && sessionId !== this.mainReference?.sessionId
      && sessionId !== this.splitStore.getSnapshot().reference?.sessionId
  }

  openToSide(sessionId: SessionId): void {
    if (!this.canOpenToSide(sessionId)) return
    this.replaceSecondary(sessionId)
    this.ctx.layout.selectPanel(null)
  }

  closeSplit(): void {
    this.detachSplit()?.release()
  }

  /** Show a Session in the second seat, keeping the split's ratio, and focus it. */
  private replaceSecondary(sessionId: SessionId): void {
    const reference = this.sessions.retain(sessionId, { source: 'splitView' })
    const previous = this.splitStore.getSnapshot().reference
    this.tabStore.set(openTab(this.tabStore.getSnapshot(), sessionId, previous?.sessionId ?? this.mainReference?.sessionId))
    this.showSplit(reference, 'secondary', this.savedSplit.getSnapshot().ratio)
    previous?.release()
  }

  /** Publish a second Session to the frame and follow its focus and ratio reports. */
  private showSplit(reference: SessionReference, focused: MainSplitSide, ratio: number): void {
    this.splitStore.set({ reference, focused })
    this.savedSplit.set({ secondary: reference.sessionId, focused, ratio })
    this.ctx.layout.openMainSplit(ratio, focused)
    this.stopSplitWatch ??= this.watchSplit()
  }

  private watchSplit(): () => void {
    const follow = (info: MainSplitInfo): void => {
      // Another owner closing the frame's split ends ours too.
      if (!info.shown) {
        this.closeSplit()
        return
      }
      const current = this.splitStore.getSnapshot()
      if (current.focused !== info.focused) this.splitStore.set({ ...current, focused: info.focused })
      const saved = this.savedSplit.getSnapshot()
      if (saved.focused !== info.focused || saved.ratio !== info.ratio) {
        this.savedSplit.set({ ...saved, focused: info.focused, ratio: info.ratio })
      }
    }
    return this.ctx.layout.mainSplit.subscribe(() => { follow(this.ctx.layout.mainSplit.getSnapshot()) })
  }

  /**
   * Return to one column without releasing the second Session.
   * @returns the detached reference, for the caller to release or promote.
   */
  private detachSplit(): SessionReference | undefined {
    const { reference } = this.splitStore.getSnapshot()
    if (reference === undefined) return undefined
    this.stopSplitWatch?.()
    this.stopSplitWatch = undefined
    this.splitStore.set({ reference: undefined, focused: 'primary' })
    this.savedSplit.set({ focused: 'primary', ratio: this.savedSplit.getSnapshot().ratio })
    if (!this.lifetime.signal.aborted) this.ctx.layout.closeMainSplit()
    return reference
  }

  /** Close the split and make its second Session the only one, keeping it retained throughout. */
  private promoteSecondary(): boolean {
    const reference = this.detachSplit()
    if (reference === undefined) return false
    this.replaceMain(reference.sessionId, this.lifetime.signal, 'reveal')
    reference.release()
    return true
  }

  /** Bring back the saved split once the main Session is restored. */
  private restoreSplit(): void {
    const saved = this.savedSplit.getSnapshot()
    const secondary = saved.secondary
    if (secondary === undefined || this.splitStore.getSnapshot().reference !== undefined) return
    if (secondary === this.mainReference?.sessionId || this.mainReference === undefined
      || this.sessions.list.getSnapshot().byId[secondary] === undefined || !this.openable(secondary)) {
      this.savedSplit.set({ focused: 'primary', ratio: saved.ratio })
      return
    }
    const reference = this.sessions.retain(secondary, { source: 'splitView' })
    this.tabStore.set(openTab(this.tabStore.getSnapshot(), secondary, this.mainReference.sessionId))
    this.showSplit(reference, saved.focused, saved.ratio)
  }

  openWorkspace(workspaceId: WorkspaceId, beforeOpen?: (sessionId: SessionId) => void): Promise<void> {
    return this.openWorkspaceSession(workspaceId, beforeOpen, true)
  }

  private async openWorkspaceSession(
    workspaceId: WorkspaceId, beforeOpen: ((sessionId: SessionId) => void) | undefined, reuse: boolean,
  ): Promise<void> {
    const navigation = AbortSignal.any([this.ctx.layout.beginNavigation(), this.lifetime.signal])
    let sessionId: SessionId
    try {
      sessionId = await this.connectBlank(workspaceId, reuse)
    } catch (error: unknown) {
      // Reported here, not in connectWorkspace: startup restoration calls that
      // directly and stays console-only.
      if (!navigation.aborted) this.notify({ kind: 'createFailed', message: creationFailureMessage(error) })
      throw error
    }
    if (navigation.aborted) return
    this.replaceMain(sessionId, navigation, 'reveal', beforeOpen)
  }

  async forkSession(
    sessionId: SessionId,
    onCreated?: (childId: SessionId) => void,
    options?: Pick<Parameters<ISessions['fork']>[0], 'allowMigration'>,
  ): Promise<SessionId> {
    return this.sessions.fork({
      sessionId,
      increaseTitle: true,
      ...onCreated === undefined ? {} : { onCreated },
      ...options?.allowMigration === undefined ? {} : { allowMigration: options.allowMigration },
    })
  }

  startSession(workspaceId?: WorkspaceId, options?: StartSessionOptions): void {
    const draftOptions = options === undefined ? undefined : { ...options }
    const initializeDraft = draftOptions !== undefined
      && (draftOptions.prompt !== undefined || draftOptions.clearPreviousDraft === true)
    const workspace = this.workspaces.list.getSnapshot()
    const sessions = this.sessions.list.getSnapshot()
    const current = this.mainReference?.sessionId
    const currentWorkspaceId = current === undefined
      ? undefined
      : workspace.items.find(item => item.sessionIds.includes(current))?.workspaceId
    const recent = workspace.phase === 'ready' && sessions.phase === 'ready'
      ? recentWorkspace(workspace.items, sessions.byId)
      : undefined
    const target = workspaceId ?? currentWorkspaceId ?? recent
    if (target === undefined) {
      if (initializeDraft) {
        this.notify({ kind: 'createFailed', message: this.ctx.locale.bind('workspace')('draft.workspaceRequired') })
        return
      }
      this.clearMain()
      return
    }
    const opening = draftOptions === undefined
      ? this.openWorkspaceSession(target, undefined, false)
      : this.openWorkspace(target, initializeDraft ? (id) => {
        const binding = this.sessions.binding(id)
        if (binding === undefined) this.draftPreparationFailed()
        this.prepareDraft(binding, draftOptions)
      } : undefined)
    void opening.catch(
      (reason: unknown) => { console.warn('new session failed:', reason) },
    )
  }

  private prepareDraft(binding: SessionBinding, options: DraftInitializationOptions): void {
    const conversation = this.ctx.get('conversation')
    if (conversation === undefined) this.draftPreparationFailed()
    if (conversation.input.requestDraftInitialization(binding, options) === 'blocked') this.draftPreparationFailed()
  }

  private draftPreparationFailed(): never {
    const message = this.ctx.locale.bind('workspace')('draft.initializationFailed')
    this.notify({ kind: 'createFailed', message })
    throw new Error(message)
  }

  async archiveSession(sessionId: SessionId, options: { readonly stopActivity?: boolean } = {}): Promise<void> {
    await this.workspaces.archiveSession(sessionId, options)
    this.dropTab(sessionId)
  }

  async unarchiveSession(sessionId: SessionId): Promise<void> {
    await this.workspaces.unarchiveSession(sessionId)
  }

  async deleteSession(sessionId: SessionId): Promise<void> {
    await this.sessions.delete(sessionId)
    this.dropTab(sessionId)
  }

  closeTab(sessionId: SessionId): void {
    const { state, neighbor } = closeTab(this.tabStore.getSnapshot(), sessionId)
    this.tabStore.set(state)
    // Closing either side of a split returns to one column showing the other.
    if (this.splitStore.getSnapshot().reference?.sessionId === sessionId) {
      this.closeSplit()
      return
    }
    if (this.mainReference?.sessionId !== sessionId) return
    if (this.promoteSecondary()) return
    if (neighbor !== undefined) this.openSession(neighbor)
    else this.startSession()
  }

  closeTabs(sessionId: SessionId, scope: 'others' | 'right'): void {
    const before = this.tabStore.getSnapshot()
    const state = closeTabs(before, sessionId, scope)
    this.tabStore.set(state)
    const secondary = this.splitStore.getSnapshot().reference?.sessionId
    if (secondary !== undefined && !state.ids.includes(secondary)) this.closeSplit()
    const active = this.mainReference?.sessionId
    if (active !== undefined && before.ids.includes(active) && !state.ids.includes(active)) this.openSession(sessionId)
  }

  reopenClosedTab(): void {
    const { state, id } = popClosedTab(this.tabStore.getSnapshot(), candidate => this.openable(candidate))
    this.tabStore.set(state)
    if (id !== undefined) this.openSession(id)
  }

  moveTab(sessionId: SessionId, index: number): void {
    this.tabStore.set(moveTab(this.tabStore.getSnapshot(), sessionId, index))
  }

  setTabPinned(sessionId: SessionId, pinned: boolean): void {
    this.tabStore.set(setTabPinned(this.tabStore.getSnapshot(), sessionId, pinned))
  }

  /** Remove a Session's tab without remembering it, moving off it when it was active. */
  private dropTab(sessionId: SessionId): void {
    const active = this.mainReference?.sessionId === sessionId
    const { state, neighbor } = closeTab(this.tabStore.getSnapshot(), sessionId)
    this.tabStore.set({ ...state, closed: state.closed.filter(id => id !== sessionId) })
    if (this.splitStore.getSnapshot().reference?.sessionId === sessionId) {
      this.closeSplit()
      return
    }
    if (!active) return
    if (this.promoteSecondary()) return
    if (neighbor !== undefined) this.openSession(neighbor)
    else this.clearMain()
  }

  private openable(sessionId: SessionId): boolean {
    const sessions = this.sessions.list.getSnapshot()
    const workspaces = this.workspaces.list.getSnapshot()
    if (sessions.phase !== 'ready' || workspaces.phase !== 'ready') return true
    return sessions.byId[sessionId] !== undefined && !workspaces.archivedSessionIds.includes(sessionId)
  }

  async pinSession(sessionId: SessionId): Promise<void> {
    await this.workspaces.pinSession(sessionId)
    const { items, pinnedSessionIds, archivedSessionIds } = this.workspaces.list.getSnapshot()
    this.view.pinSessionOrder(
      sessionId,
      pinOrderAccounts(items, sessionId),
      pinOrderSource(items, this.sessions.list.getSnapshot(), { pinnedSessionIds, archivedSessionIds }),
    )
  }

  async unpinSession(sessionId: SessionId): Promise<void> {
    await this.workspaces.unpinSession(sessionId)
  }

  async pickDirectory(): Promise<string | null> {
    const result = await this.directoryPicker.pick()
    if (!result.ok) throw new Error(`directory picker failed: ${result.error.message}`)
    return result.value
  }

  async listDirectory(path?: string, signal?: AbortSignal): Promise<DirectoryListing> {
    const result = await this.directoryPicker.list(path, signal)
    if (!result.ok) throw new DirectoryBrowseError(result.error)
    return result.value
  }

  async listPlaces(signal?: AbortSignal): Promise<DirectoryPlaces> {
    const result = await this.directoryPicker.places(signal)
    if (!result.ok) throw new DirectoryBrowseError(result.error)
    return result.value
  }

  async createDirectory(path: string, name: string): Promise<string> {
    const result = await this.directoryPicker.createDirectory(path, name)
    if (!result.ok) throw new DirectoryBrowseError(result.error)
    return result.value
  }

  private watchNavigation(): () => void {
    let initial: 'waiting' | 'connecting' | 'done' = 'waiting'
    const reconcile = (): void => {
      if (this.lifetime.signal.aborted) return
      this.pruneClosedSessions()
      if (this.clearArchivedCurrent()) return
      if (initial !== 'waiting') return
      const workspace = this.workspaces.list.getSnapshot()
      const sessions = this.sessions.list.getSnapshot()
      if (workspace.phase !== 'ready' || sessions.phase !== 'ready') return
      if (this.mainReference !== undefined) {
        initial = 'done'
        this.restoreSplit()
        return
      }
      initial = 'connecting'
      void this.restoreSelection(workspace, sessions).then(
        () => {
          initial = 'done'
          this.restoreSplit()
        },
        (reason: unknown) => {
          if (this.lifetime.signal.aborted) return
          initial = 'waiting'
          console.warn('initial Session restoration failed:', reason)
        },
      )
    }

    const disposeWorkspaces = this.workspaces.list.subscribe(reconcile)
    const disposeSessions = this.sessions.list.subscribe(reconcile)
    reconcile()
    return () => {
      this.lifetime.abort()
      disposeSessions()
      disposeWorkspaces()
    }
  }

  private async restoreSelection(workspaces: WorkspaceSnapshot, sessions: SessionListState): Promise<void> {
    const saved = this.selection.getSnapshot()
    if (saved.subagentAddress !== undefined) {
      this.replaceMain(saved.subagentAddress, this.lifetime.signal, 'preserve')
      return
    }
    const summary = saved.sessionId === undefined ? undefined : sessions.byId[saved.sessionId]
    const workspace = summary === undefined ? undefined
      : workspaces.items.find(item => item.sessionIds.includes(summary.id))
    if (summary !== undefined && (!summary.blank || workspace === undefined)) {
      this.replaceMain(summary.id, this.lifetime.signal, 'preserve')
      return
    }
    const navigation = AbortSignal.any([this.ctx.layout.beginNavigation(), this.lifetime.signal])
    let sessionId: SessionId | undefined
    if (summary !== undefined && workspace !== undefined && summary.cwd === workspace.path
      && !workspaces.archivedSessionIds.includes(summary.id)) {
      sessionId = await this.reuseBlank(workspace.workspaceId, summary.id)
    }
    let target = workspace?.workspaceId ?? recentWorkspace(workspaces.items, sessions.byId)
    if (target === undefined && workspaces.items.length === 0 && sessions.ids.length === 0) {
      const prepared = await this.initializeDefaultWorkspace(navigation)
      if (navigation.aborted) return
      target = prepared?.workspaceId
    }
    if (sessionId === undefined && target !== undefined) sessionId = await this.connectWorkspace(target)
    if (sessionId !== undefined && !navigation.aborted) {
      this.replaceMain(sessionId, navigation, 'preserve')
    }
  }

  private async initializeDefaultWorkspace(signal: AbortSignal): Promise<WorkspaceView | undefined> {
    try {
      return await this.workspaces.initializeDefault(signal)
    } catch (_error: unknown) {
      if (!signal.aborted) this.notify({ kind: 'defaultWorkspaceFailed' })
      return undefined
    }
  }

  /** Drop tabs whose Session was deleted or archived elsewhere, once both lists are loaded. */
  private pruneClosedSessions(): void {
    if (this.sessions.list.getSnapshot().phase !== 'ready' || this.workspaces.list.getSnapshot().phase !== 'ready') return
    const current = this.mainReference?.sessionId
    const secondary = this.splitStore.getSnapshot().reference?.sessionId
    this.tabStore.set(pruneTabs(this.tabStore.getSnapshot(), id => id === current || id === secondary || this.openable(id)))
  }

  /** @returns true when an archived current selection was cleared. */
  private clearArchivedCurrent(): boolean {
    const secondary = this.splitStore.getSnapshot().reference?.sessionId
    if (secondary !== undefined && this.workspaces.list.getSnapshot().archivedSessionIds.includes(secondary)) {
      this.dropTab(secondary)
    }
    const current = this.mainReference?.sessionId
    if (current === undefined
      || !this.workspaces.list.getSnapshot().archivedSessionIds.includes(current)) return false
    this.dropTab(current)
    return true
  }

  private clearMain(): void {
    const previous = this.mainReference
    this.mainReference = undefined
    this.selection.set({})
    previous?.release()
    this.ctx.layout.selectPanel(null)
  }

  private replaceMain(
    target: SessionTarget,
    signal: AbortSignal,
    panel: 'reveal' | 'preserve',
    beforeOpen?: (sessionId: SessionId) => void,
  ): void {
    signal.throwIfAborted()
    const reference = this.sessions.retain(target, { source: 'mainView' })
    try {
      signal.throwIfAborted()
      beforeOpen?.(reference.sessionId)
      if (signal.aborted) {
        reference.release()
        return
      }
      const subagentAddress = typeof target === 'string'
        ? this.sessions.subagentAddress(reference.sessionId)
        : target
      this.selection.set({
        sessionId: reference.sessionId,
        ...(subagentAddress === undefined ? {} : { subagentAddress }),
      })
    } catch (error: unknown) {
      reference.release()
      throw error
    }
    const previous = this.mainReference
    this.mainReference = reference
    this.tabStore.set(openTab(this.tabStore.getSnapshot(), reference.sessionId, previous?.sessionId))
    previous?.release()
    if (panel === 'reveal') this.ctx.layout.selectPanel(null)
  }

}

/**
 * `error` as the Session Controller's creation failure, or undefined when it
 * is not one. Client plugin bundles do not share error-class identity, so the
 * name decides.
 */
function sessionCreateErrorOf(error: unknown): SessionCreateError | undefined {
  return error instanceof Error && error.name === 'SessionCreateError' ? error as SessionCreateError : undefined
}

/**
 * The words a failed Session creation is reported in: a Host refusal keeps its
 * stable code and message; any other failure keeps its own message.
 */
function creationFailureMessage(error: unknown): string {
  const refused = sessionCreateErrorOf(error)
  if (refused !== undefined) return `${refused.rpcError.code}: ${refused.rpcError.message}`
  return error instanceof Error ? error.message : String(error)
}

/** Stable tie-breaking follows Host Workspace order. */
function recentWorkspace(
  workspaces: readonly WorkspaceView[],
  sessions: SessionListState['byId'],
): WorkspaceId | undefined {
  let selected: WorkspaceId | undefined
  let selectedTime = Number.NEGATIVE_INFINITY
  for (const workspace of workspaces) {
    let latest = Number.NEGATIVE_INFINITY
    for (const sessionId of workspace.sessionIds) {
      const session = sessions[sessionId]
      if (session !== undefined) latest = Math.max(latest, session.updatedAt)
    }
    if (latest === Number.NEGATIVE_INFINITY) latest = Date.parse(workspace.createdAt)
    if (selected === undefined || latest > selectedTime) {
      selected = workspace.workspaceId
      selectedTime = latest
    }
  }
  return selected
}

export { UiWorkspaceService }
