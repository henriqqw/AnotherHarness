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
import type { MainSplitInfo } from '@squidharness/squid-client-ui-layout/client'
import type { DraftInitializationOptions } from '@squidharness/squid-client-ui-conversation/client'
import type { RowToast } from './contract/slots.ts'
import { pinOrderAccounts, pinOrderSource } from './pin-order.ts'
import {
  closeTab, closeTabs, EMPTY_TABS, moveTab, openTab, popClosedTab, pruneTabs, restoreTabs, setTabPinned,
  type SessionTabsState,
} from './tabs.ts'
import type { WorkspaceViewStoreActions } from './stores.ts'
import { equalSizes, NO_SAVED_SPLIT, parseSavedSplit, type SavedSplit } from './split/model.ts'

interface MainSelection {
  readonly sessionId?: SessionId
  readonly subagentAddress?: SubagentAddress
}

/**
 * The live split view (specs/client/0011, specs/client/0014): the Sessions
 * shown beside the main one and the focused pane. Pane 0 is the main Session;
 * pane n ≥ 1 is `references[n - 1]`.
 */
export interface SessionSplitView {
  /** Sessions beside the main one, left to right, each retained once with the `splitView` source; empty while one column shows. */
  readonly references: readonly SessionReference[]
  /** Focused pane; the active tab, shortcuts and navigation follow it. Always 0 while `references` is empty. */
  readonly focused: number
  /** Shares of the panes beside the main one within the second seat, one per reference, summing to 1. */
  readonly sizes: readonly number[]
}

/** The split view while the main area shows one column. */
export const NO_SPLIT_VIEW: SessionSplitView = { references: [], focused: 0, sizes: [] }

/** Browser storage key of the split view. */
export const SPLIT_STORAGE_KEY = 'squid.sessions.split.v2'

/** Browser storage key of the two-pane split view (specs/client/0011), read once when no current record exists. */
export const LEGACY_SPLIT_STORAGE_KEY = 'squid.sessions.split.v1'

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
  /** Live split view (specs/client/0011, specs/client/0014). */
  readonly split: { getSnapshot(): SessionSplitView; subscribe(listener: () => void): () => void }
  /**
   * Whether a Session can open in a new pane now: a main Session is shown, the
   * frame fits one more pane (`ctx.layout.mainSplit` capacity), and the
   * Session is not on screen.
   * @param sessionId - candidate Session.
   * @returns true when `openToSide` would add a pane.
   */
  canOpenToSide(sessionId: SessionId): boolean
  /**
   * Show a Session in a new pane and focus it; every pane then takes an equal
   * width. A Session already on screen only takes focus; otherwise nothing
   * happens unless `canOpenToSide` holds.
   * @param sessionId - Session to open; its tab opens too.
   * @param pane - position of the new pane, from 1 (right of the main pane) to the pane count; absent appends it.
   */
  openToSide(sessionId: SessionId, pane?: number): void
  /**
   * Show a Session in an existing pane instead of that pane's Session, whose
   * tab stays open. A Session already on screen only takes focus.
   * @param sessionId - Session to show; its tab opens too.
   * @param pane - target pane: 0 is the main pane.
   */
  showInPane(sessionId: SessionId, pane: number): void
  /**
   * Focus one pane of a shown split; ignored for a pane that does not exist.
   * @param pane - target pane: 0 is the main pane.
   */
  focusPane(pane: number): void
  /**
   * Close one pane; its tab stays open and the remaining panes take equal
   * widths. Closing the main pane moves the first other pane into it.
   * @param pane - target pane: 0 is the main pane.
   */
  closePane(pane: number): void
  /**
   * Resize the panes beside the main one.
   * @param sizes - shares within the second seat, one per pane beside the main one; ignored when the count differs.
   */
  setSplitSizes(sizes: readonly number[]): void
  /** Close every pane beside the main one; their tabs stay open and the main area returns to one column. */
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
  private readonly savedSplit = createSnapshotStore<SavedSplit>(NO_SAVED_SPLIT, { persist: { name: SPLIT_STORAGE_KEY } })
  private readonly splitStore = createSnapshotStore<SessionSplitView>(NO_SPLIT_VIEW)
  readonly split: UiWorkspace['split'] = this.splitStore
  private stopSplitWatch: (() => void) | undefined
  /** Pane beside the main one that takes focus when the frame reports focus entering the second seat. */
  private lastSeatPane = 1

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
    this.savedSplit.set(parseSavedSplit(storedSplit(this.savedSplit.getSnapshot()), this.ctx.layout.mainSplitLimits))
    ctx.effect(() => {
      const stop = this.watchNavigation()
      return () => {
        stop()
        this.lifetime.abort()
        const reference = this.mainReference
        this.mainReference = undefined
        reference?.release()
        for (const seat of this.detachSplit()) seat.release()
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
    const split = this.splitStore.getSnapshot()
    if (split.references.length > 0 && typeof target === 'string') {
      // With a split, navigation lands on the focused pane; a Session already
      // on screen only takes focus.
      const pane = this.paneOf(target)
      if (pane > 0) {
        this.focusPane(pane)
        this.ctx.layout.selectPanel(null)
        return
      }
      if (pane === 0) {
        this.focusPane(0)
      } else if (split.focused > 0) {
        this.replaceSeat(split.focused - 1, target)
        this.ctx.layout.selectPanel(null)
        return
      }
    }
    this.replaceMain(target, this.lifetime.signal, 'reveal')
  }

  canOpenToSide(sessionId: SessionId): boolean {
    const frame = this.ctx.layout.mainSplit.getSnapshot()
    return frame.available && this.mainReference !== undefined
      && this.splitStore.getSnapshot().references.length + 1 < frame.capacity
      && this.paneOf(sessionId) === -1
  }

  openToSide(sessionId: SessionId, pane?: number): void {
    if (this.focusVisible(sessionId) || !this.canOpenToSide(sessionId)) return
    const { references } = this.splitStore.getSnapshot()
    const seat = Math.min(Math.max((pane ?? references.length + 1) - 1, 0), references.length)
    const reference = this.sessions.retain(sessionId, { source: 'splitView' })
    const left = seat === 0 ? this.mainReference?.sessionId : references[seat - 1]?.sessionId
    this.tabStore.set(openTab(this.tabStore.getSnapshot(), sessionId, left))
    const next = [...references.slice(0, seat), reference, ...references.slice(seat)]
    this.showSplit(next, seat + 1, 1 / (next.length + 1), equalSizes(next.length))
    this.ctx.layout.selectPanel(null)
  }

  showInPane(sessionId: SessionId, pane: number): void {
    if (this.focusVisible(sessionId)) return
    if (pane === 0) {
      this.focusPane(0)
      this.replaceMain(sessionId, this.lifetime.signal, 'reveal')
      return
    }
    if (!Number.isInteger(pane) || pane < 0 || pane > this.splitStore.getSnapshot().references.length) return
    this.replaceSeat(pane - 1, sessionId)
    this.ctx.layout.selectPanel(null)
  }

  focusPane(pane: number): void {
    const split = this.splitStore.getSnapshot()
    if (split.references.length === 0 || !Number.isInteger(pane) || pane < 0 || pane > split.references.length) return
    if (split.focused !== pane) this.publishSplit({ ...split, focused: pane })
    this.ctx.layout.focusMainSplit(pane === 0 ? 'primary' : 'secondary')
  }

  closePane(pane: number): void {
    if (pane === 0) {
      this.promoteFirstSeat()
      return
    }
    if (!Number.isInteger(pane) || pane < 1) return
    this.removeSeat(pane - 1)?.release()
  }

  setSplitSizes(sizes: readonly number[]): void {
    const split = this.splitStore.getSnapshot()
    if (split.references.length === 0 || sizes.length !== split.references.length) return
    this.publishSplit({ ...split, sizes: [...sizes] })
  }

  closeSplit(): void {
    for (const seat of this.detachSplit()) seat.release()
  }

  /**
   * The pane showing a Session.
   * @param sessionId - Session to look for.
   * @returns 0 for the main Session, n ≥ 1 for a pane beside it, -1 when the Session is not on screen.
   */
  private paneOf(sessionId: SessionId): number {
    if (this.mainReference?.sessionId === sessionId) return 0
    const index = this.splitStore.getSnapshot().references.findIndex(reference => reference.sessionId === sessionId)
    return index === -1 ? -1 : index + 1
  }

  /**
   * Focus a Session's pane and leave any global panel when it is on screen.
   * @param sessionId - Session to focus.
   * @returns whether the Session is on screen.
   */
  private focusVisible(sessionId: SessionId): boolean {
    const pane = this.paneOf(sessionId)
    if (pane === -1) return false
    this.focusPane(pane)
    this.ctx.layout.selectPanel(null)
    return true
  }

  /** Show a Session in one pane beside the main one, keeping the widths, and focus it. */
  private replaceSeat(seat: number, sessionId: SessionId): void {
    const split = this.splitStore.getSnapshot()
    const previous = split.references[seat]
    /* v8 ignore next -- callers pass an existing pane */
    if (previous === undefined) return
    const reference = this.sessions.retain(sessionId, { source: 'splitView' })
    this.tabStore.set(openTab(this.tabStore.getSnapshot(), sessionId, previous.sessionId))
    const references = split.references.map((current, index) => index === seat ? reference : current)
    this.showSplit(references, seat + 1, this.ctx.layout.mainSplit.getSnapshot().ratio, split.sizes)
    previous.release()
  }

  /**
   * Take one pane beside the main one out of the split without releasing its
   * Session; the remaining panes take equal widths and focus stays on its
   * pane, or moves to the closed pane's right neighbor, else its left one.
   * @param seat - index into the split's references.
   * @returns the removed reference, for the caller to release or promote; undefined when no such pane exists.
   */
  private removeSeat(seat: number): SessionReference | undefined {
    const split = this.splitStore.getSnapshot()
    const reference = split.references[seat]
    if (reference === undefined) return undefined
    if (split.references.length === 1) return this.detachSplit()[0]
    const references = split.references.filter((_, index) => index !== seat)
    const pane = seat + 1
    const focused = split.focused < pane ? split.focused
      : split.focused > pane ? split.focused - 1
        : Math.min(pane, references.length)
    this.showSplit(references, focused, 1 / (references.length + 1), equalSizes(references.length))
    return reference
  }

  /** Publish the split to the frame, store it, and follow the frame's focus and ratio reports. */
  private showSplit(references: readonly SessionReference[], focused: number, ratio: number, sizes: readonly number[]): void {
    this.splitStore.set({ references, focused, sizes })
    if (focused > 0) this.lastSeatPane = focused
    this.ctx.layout.openMainSplit(ratio, focused === 0 ? 'primary' : 'secondary')
    this.stopSplitWatch ??= this.watchSplit()
    this.saveSplit()
  }

  /** Replace the live split's focus or sizes and store it. */
  private publishSplit(split: SessionSplitView): void {
    this.splitStore.set(split)
    if (split.focused > 0) this.lastSeatPane = split.focused
    this.saveSplit()
  }

  private saveSplit(): void {
    const { references, focused, sizes } = this.splitStore.getSnapshot()
    this.savedSplit.set({
      sessions: references.map(reference => reference.sessionId),
      focused,
      ratio: this.ctx.layout.mainSplit.getSnapshot().ratio,
      sizes,
    })
  }

  private watchSplit(): () => void {
    const follow = (info: MainSplitInfo): void => {
      // Another owner closing the frame's split ends ours too.
      if (!info.shown) {
        this.closeSplit()
        return
      }
      const current = this.splitStore.getSnapshot()
      // The frame knows sides only: focus entering the second seat returns to
      // the pane beside the main one that last held it.
      const focused = info.focused === 'primary' ? 0
        : current.focused > 0 ? current.focused : Math.min(this.lastSeatPane, current.references.length)
      if (current.focused !== focused) this.publishSplit({ ...current, focused })
      else if (this.savedSplit.getSnapshot().ratio !== info.ratio) this.saveSplit()
    }
    return this.ctx.layout.mainSplit.subscribe(() => { follow(this.ctx.layout.mainSplit.getSnapshot()) })
  }

  /**
   * Return to one column without releasing the panes beside the main one.
   * @returns the detached references, for the caller to release or promote.
   */
  private detachSplit(): readonly SessionReference[] {
    const { references } = this.splitStore.getSnapshot()
    if (references.length === 0) return references
    this.stopSplitWatch?.()
    this.stopSplitWatch = undefined
    this.splitStore.set(NO_SPLIT_VIEW)
    this.savedSplit.set({ ...NO_SAVED_SPLIT, ratio: this.savedSplit.getSnapshot().ratio })
    if (!this.lifetime.signal.aborted) this.ctx.layout.closeMainSplit()
    return references
  }

  /**
   * Make the first pane beside the main one the main Session, keeping it
   * retained throughout; the other panes stay and focus moves to the main pane.
   * Without a split nothing happens.
   */
  private promoteFirstSeat(): void {
    const reference = this.removeSeat(0)
    if (reference === undefined) return
    this.focusPane(0)
    this.replaceMain(reference.sessionId, this.lifetime.signal, 'reveal')
    reference.release()
  }

  /** Bring back the saved split once the main Session is restored. */
  private restoreSplit(): void {
    const saved = this.savedSplit.getSnapshot()
    const main = this.mainReference?.sessionId
    if (this.splitStore.getSnapshot().references.length > 0 || main === undefined) return
    const sessions = saved.sessions.filter(id => id !== main
      && this.sessions.list.getSnapshot().byId[id] !== undefined && this.openable(id))
    if (sessions.length === 0) {
      if (saved.sessions.length > 0) this.savedSplit.set({ ...NO_SAVED_SPLIT, ratio: saved.ratio })
      return
    }
    let left: SessionId = main
    const references = sessions.map((id) => {
      const reference = this.sessions.retain(id, { source: 'splitView' })
      this.tabStore.set(openTab(this.tabStore.getSnapshot(), id, left))
      left = id
      return reference
    })
    // A pane whose Session is gone leaves the rest at equal widths, focused on the main pane.
    const intact = sessions.length === saved.sessions.length
    this.showSplit(
      references,
      intact ? saved.focused : 0,
      intact ? saved.ratio : 1 / (references.length + 1),
      intact ? saved.sizes : equalSizes(references.length),
    )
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
    // With a split, closing a pane's tab closes only that pane.
    if (this.closeVisible(sessionId)) return
    if (this.mainReference?.sessionId !== sessionId) return
    if (neighbor !== undefined) this.openSession(neighbor)
    else this.startSession()
  }

  closeTabs(sessionId: SessionId, scope: 'others' | 'right'): void {
    const before = this.tabStore.getSnapshot()
    const state = closeTabs(before, sessionId, scope)
    this.tabStore.set(state)
    for (const reference of this.splitStore.getSnapshot().references) {
      if (!state.ids.includes(reference.sessionId)) this.closePane(this.paneOf(reference.sessionId))
    }
    const active = this.mainReference?.sessionId
    if (active === undefined || !before.ids.includes(active) || state.ids.includes(active)) return
    // The kept tab moves into the main pane, out of its own pane when it had one.
    const carried = this.removeSeat(this.paneOf(sessionId) - 1)
    this.focusPane(0)
    this.replaceMain(sessionId, this.lifetime.signal, 'reveal')
    carried?.release()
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
    const { state, neighbor } = closeTab(this.tabStore.getSnapshot(), sessionId)
    this.tabStore.set({ ...state, closed: state.closed.filter(id => id !== sessionId) })
    if (this.closeVisible(sessionId)) return
    if (this.mainReference?.sessionId !== sessionId) return
    if (neighbor !== undefined) this.openSession(neighbor)
    else this.clearMain()
  }

  /**
   * Close the pane of a Session whose tab went away while a split is shown.
   * @param sessionId - Session whose tab closed.
   * @returns whether a split was shown with the Session in one of its panes, main pane included.
   */
  private closeVisible(sessionId: SessionId): boolean {
    if (this.splitStore.getSnapshot().references.length === 0) return false
    const pane = this.paneOf(sessionId)
    if (pane === -1) return false
    this.closePane(pane)
    return true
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
    this.tabStore.set(pruneTabs(this.tabStore.getSnapshot(), id => this.paneOf(id) !== -1 || this.openable(id)))
  }

  /** @returns true when an archived current selection was cleared. */
  private clearArchivedCurrent(): boolean {
    const archived = this.workspaces.list.getSnapshot().archivedSessionIds
    for (const reference of this.splitStore.getSnapshot().references) {
      if (archived.includes(reference.sessionId)) this.dropTab(reference.sessionId)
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

/**
 * The stored split to parse: the current record, or once, the two-pane
 * predecessor, which is then removed.
 * @param current - the current record as rehydrated from browser storage.
 * @returns the record to parse.
 */
function storedSplit(current: SavedSplit): unknown {
  if (typeof localStorage === 'undefined' || localStorage.getItem(SPLIT_STORAGE_KEY) !== null) return current
  const legacy = localStorage.getItem(LEGACY_SPLIT_STORAGE_KEY)
  if (legacy === null) return current
  localStorage.removeItem(LEGACY_SPLIT_STORAGE_KEY)
  try {
    const parsed: unknown = JSON.parse(legacy)
    return parsed
  } catch (_error: unknown) {
    // A corrupt record carries no split to restore; one column is the safe reading.
    return current
  }
}

export { UiWorkspaceService }
