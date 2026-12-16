/** Client terminal model service; views are keyed independently from Host terminal identities. */
import { Service, type Context } from '@squidharness/cordis'
import { remoteErrorOf } from '@squidharness/squid-typert-protocol'
import type { SessionId } from '@squidharness/squid-session/types'
import type {} from '@squidharness/squid-api-gateway/client'
import { TerminalView, type TerminalLaunch, type TerminalRemote } from './model.ts'
import { AgentTerminalView } from './agent-view.ts'
import { createSnapshotStore, type SnapshotStore } from '@squidharness/squid-client-store'
import { randomUUID } from '@squidharness/squid-util-crypto'
import type { AgentTerminalInfo, TerminalProfileView, WebTerminalId, WebTerminalInfo } from '../types.ts'
import { chooseProfile, rememberProfile } from './shell-preference.ts'
import { TerminalCloseRequests, type TerminalCloseRequest } from './close-requests.ts'
import { TerminalWindowHold } from './retention.ts'
import { TerminalBindings } from './bindings.ts'

export type { TerminalView, TerminalViewState, TerminalViewIssue, TerminalRenderFrame, TerminalRemote, TerminalLaunch, TerminalScreenModel } from './model.ts'
export { AgentTerminalView } from './agent-view.ts'

declare module '@squidharness/cordis' {
  interface Context {
    /** React-free browser terminal views and explicit process cleanup. */
    webTerminals: ClientTerminals
  }
}

/** Host terminal profiles with the browser's remembered available choice. */
export interface TerminalLaunchShells {
  readonly shells: readonly TerminalProfileView[]
  /** Profile identity the menu preselects. */
  readonly selectedShell: string | undefined
  /** The Host default profile, when one is configured and available. */
  readonly defaultProfileId?: string | undefined
}

/** A failed background close that can be retried without restoring its tab. */
export interface TerminalCloseFailure {
  readonly id: WebTerminalId
  readonly title: string
  readonly message: string
}

/** Session and occurrence lookup, independent tab and terminal identities and background cleanup. */
export class ClientTerminals extends Service {
  /** Failed cleanup tasks; successful and in-progress closes have no visible notification. */
  readonly closeFailures: SnapshotStore<readonly TerminalCloseFailure[]> = createSnapshotStore<readonly TerminalCloseFailure[]>([])
  private readonly requests = new TerminalCloseRequests()
  private readonly closing = new Map<WebTerminalId, Promise<void>>()
  private readonly closed = new Set<WebTerminalId>(this.requests.pending().map(request => request.id))
  private disposed = false
  private readonly views = new Map<SessionId, Map<string, TerminalView>>()
  private readonly agentViews = new Map<string, AgentTerminalView>()
  private readonly bindings = new TerminalBindings()
  private readonly holds = new Map<SessionId, Map<WebTerminalId, TerminalWindowHold>>()
  private readonly releasing = new Set<Promise<void>>()
  private openTabs: readonly { sessionId: SessionId; tabId: string; contentId: string }[] = []

  /**
   * @param ctx - Client root Context with Gateway and terminal Remote namespace.
   * @param remote - generated terminal namespace.
   */
  constructor(ctx: Context, private readonly remote: TerminalRemote) {
    super(ctx, 'webTerminals')
    ctx.effect(() => async () => {
      this.disposed = true
      const detaching = [...this.views.values()].flatMap(views => [...views.values()].map(view => view.dispose()))
      this.views.clear()
      const agents = [...this.agentViews.values()].map(view => view.dispose())
      this.agentViews.clear()
      this.bindings.clear()
      const holds = [...this.holds.values()].flatMap(holds => [...holds.values()].map(hold => hold.dispose()))
      this.holds.clear()
      await Promise.all([...detaching, ...agents, ...holds, ...this.releasing, ...this.closing.values()])
    }, 'terminal-controller.client.views')
    for (const request of this.requests.pending()) this.cleanup(request)
  }

  /**
   * Return the stable model for one sidebar occurrence.
   * @param sessionId - owning Session.
   * @param key - sidebar occurrence key.
   * @param contentId - globally unique content identity; layout-local tab ids are not persistence keys.
   * @param terminalId - existing Host identity when restoring a listed terminal; otherwise reuse the saved content identity.
   * @param launch - explicit profile or legacy shell path for a new terminal; restored terminals retain their own shell.
   * @returns its observable state and terminal commands.
   */
  view(sessionId: SessionId, key: string, contentId: string, terminalId?: WebTerminalId, launch?: TerminalLaunch): TerminalView {
    let views = this.views.get(sessionId)
    if (views === undefined) { views = new Map(); this.views.set(sessionId, views) }
    let view = views.get(key)
    if (view === undefined) {
      const saved = terminalId ?? this.bindings.get(sessionId, contentId)
      const id = saved ?? randomUUID() as WebTerminalId
      this.bindings.set(sessionId, contentId, id)
      view = new TerminalView(sessionId, this.remote, this.ctx.remote, id, saved === undefined, launch,
        signal => this.hold(sessionId, id).ready(signal))
      views.set(key, view)
      this.reconcileHolds()
      void view.refresh()
    }
    return view
  }

  /**
   * Return the live view of one agent terminal occurrence; a different terminal replaces the old view.
   * @param sessionId - owning Session.
   * @param key - sidebar occurrence key.
   * @param terminalId - the agent PTY session shown in that occurrence.
   * @returns the agent terminal view.
   */
  agentView(sessionId: SessionId, key: string, terminalId: string): AgentTerminalView {
    const slot = JSON.stringify([sessionId, key])
    const existing = this.agentViews.get(slot)
    if (existing?.terminalId === terminalId) return existing
    void existing?.dispose()
    const view = new AgentTerminalView(sessionId, this.remote, this.ctx.remote, terminalId)
    this.agentViews.set(slot, view)
    return view
  }

  /**
   * Stop following an agent terminal when its tab closes; the agent terminal keeps running.
   * @param sessionId - owning Session.
   * @param key - sidebar occurrence key.
   */
  releaseAgentView(sessionId: SessionId, key: string): void {
    const slot = JSON.stringify([sessionId, key])
    void this.agentViews.get(slot)?.dispose()
    this.agentViews.delete(slot)
  }

  /**
   * List the agent's terminals in one Session.
   * @param sessionId - target Session.
   * @param signal - the menu request lifetime.
   * @returns the agent terminals.
   */
  async agentTerminals(sessionId: SessionId, signal: AbortSignal): Promise<readonly AgentTerminalInfo[]> {
    const result = await this.remote.agentList(sessionId)
    signal.throwIfAborted()
    if (!result.ok) throw new Error(result.error.message)
    return result.value
  }

  /**
   * Discover available launch choices on demand without allocating a PTY.
   * @param sessionId - target Session.
   * @param signal - the menu request lifetime.
   * @returns the Host profiles and the currently usable browser preference.
   */
  async launchShells(sessionId: SessionId, signal: AbortSignal): Promise<TerminalLaunchShells> {
    const result = await this.remote.profiles(sessionId, signal)
    if (!result.ok) throw new Error(result.error.message)
    return {
      shells: result.value.profiles, selectedShell: chooseProfile(result.value),
      ...result.value.defaultProfileId === undefined ? {} : { defaultProfileId: result.value.defaultProfileId },
    }
  }

  /**
   * Remember the guide selection before allocating its terminal tab.
   * @param profileId - profile selected from the Host profile list.
   */
  selectShell(profileId: string): void { rememberProfile(profileId) }

  /**
   * Save a close intent and release the tab immediately; cleanup outlives DOM unmount and reload.
   * @param sessionId - owning Session.
   * @param key - sidebar occurrence key, including an inactive restored tab.
   * @param contentId - globally unique content identity whose binding is removed.
   * @param terminalId - restored identity if the tab has no model yet.
   */
  close(sessionId: SessionId, key: string, contentId: string, terminalId?: WebTerminalId): void {
    const views = this.views.get(sessionId)
    const view = views?.get(key)
    const id = view?.id ?? terminalId ?? this.bindings.get(sessionId, contentId)
    if (id === undefined) return
    const request: TerminalCloseRequest = { sessionId, id, title: view?.state.getSnapshot().title ?? key }
    this.closed.add(id)
    this.requests.save(request)
    this.bindings.delete(sessionId, contentId)
    views?.delete(key)
    if (views?.size === 0) this.views.delete(sessionId)
    this.cleanup(request, view)
    this.reconcileHolds()
  }

  /**
   * Reconcile this window's open terminal occurrences, including dormant saved Sessions.
   * @param tabs - terminal-kind membership supplied by the sidebar layout owner.
   */
  retainTabs(tabs: readonly { sessionId: SessionId; tabId: string; contentId: string }[]): void {
    this.openTabs = tabs
    this.reconcileHolds()
  }

  private hold(sessionId: SessionId, id: WebTerminalId): TerminalWindowHold {
    let holds = this.holds.get(sessionId)
    if (holds === undefined) { holds = new Map(); this.holds.set(sessionId, holds) }
    let hold = holds.get(id)
    if (hold === undefined || hold.failed) {
      if (hold !== undefined) this.release(hold)
      hold = new TerminalWindowHold(this.ctx.remote, this.remote, sessionId, id)
      holds.set(id, hold)
    }
    return hold
  }

  private reconcileHolds(): void {
    if (this.disposed) return
    const wanted = new Map<SessionId, Set<WebTerminalId>>()
    for (const tab of this.openTabs) {
      const id = this.bindings.get(tab.sessionId, tab.contentId)
      if (id === undefined || this.closed.has(id)) continue
      let ids = wanted.get(tab.sessionId)
      if (ids === undefined) { ids = new Set(); wanted.set(tab.sessionId, ids) }
      ids.add(id)
      const view = this.views.get(tab.sessionId)?.get(tab.tabId)
      if (view === undefined || view.state.getSnapshot().info !== undefined) {
        if (!this.holds.get(tab.sessionId)?.has(id)) this.hold(tab.sessionId, id)
      }
    }
    for (const [sessionId, holds] of this.holds) {
      for (const [id, hold] of holds) {
        if (!wanted.get(sessionId)?.has(id)) { holds.delete(id); this.release(hold) }
      }
      if (holds.size === 0) this.holds.delete(sessionId)
    }
  }

  private release(hold: TerminalWindowHold): void {
    const releasing = hold.dispose().finally(() => { this.releasing.delete(releasing) })
    this.releasing.add(releasing)
    void releasing.catch((error: unknown) => { this.ctx.logger.warn('Terminal hold release failed', error) })
  }

  /**
   * Query Host terminals without a live view or unfinished close.
   * @param sessionId - Session being displayed.
   * @returns terminals available for opening as recovered tabs.
   */
  async recover(sessionId: SessionId): Promise<WebTerminalInfo[]> {
    const result = await this.remote.list(sessionId)
    if (!result.ok) throw new Error(result.error.message)
    const held = new Set([...(this.views.get(sessionId)?.values() ?? [])].map(view => view.id))
    const closing = new Set(this.requests.pending().map(request => request.id))
    return result.value.filter(info => !held.has(info.id) && !closing.has(info.id) && !this.closed.has(info.id))
  }

  /**
   * Retry a saved close request without reopening its tab.
   * @param id - failed terminal identity.
   */
  retryClose(id: WebTerminalId): void {
    const record = this.requests.pending().find(item => item.id === id)
    if (record !== undefined) this.cleanup(record)
  }

  private cleanup(record: TerminalCloseRequest, view?: TerminalView): void {
    if (this.closing.has(record.id) || this.disposed) return
    this.closeFailures.set(this.closeFailures.getSnapshot().filter(failure => failure.id !== record.id))
    const pending = (async () => {
      if (view !== undefined) await view.close()
      else {
        const result = await this.remote.close(record.sessionId, record.id)
        if (!result.ok) throw result.error
      }
      this.requests.remove(record.id)
    })().catch((error: unknown) => {
      if (remoteErrorOf(error)?.code === 'session/not-found') {
        this.requests.remove(record.id)
        return
      }
      if (!this.disposed) this.closeFailures.set([...this.closeFailures.getSnapshot(), {
        id: record.id, title: record.title,
        message: error instanceof Error ? error.message : String(error),
      }])
    }).then(async () => {
      await view?.dispose()
      this.closing.delete(record.id)
    })
    this.closing.set(record.id, pending)
  }
}

/** Required Client transport and terminal namespace. */
export const inject = ['remote', 'remote.terminal']

/**
 * Install the Client terminal models.
 * @param ctx - Client root Context.
 */
export function apply(ctx: Context): void {
  new ClientTerminals(ctx, ctx.remote.terminal)
}
