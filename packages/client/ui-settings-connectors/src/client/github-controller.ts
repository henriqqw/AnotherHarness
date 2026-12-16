/**
 * The GitHub connector card's data: the CLI status read from the Host, one
 * browser sign-in at a time, token sign-in, and sign-out. A pasted token is
 * passed straight to the Host and never enters the snapshot.
 */

import { createSnapshotStore, type SnapshotStore } from '@squidharness/squid-client-store'
import type { RemoteResult } from '@squidharness/squid-api-remotes/client'
import type {
  GitHubBrowserLoginEvent, GitHubConnectorStatus, GitHubLoginFailureReason,
} from '@squidharness/squid-api-github-connector/client'

/** Where a browser sign-in stands. */
export type GitHubLoginState =
  | { readonly phase: 'idle' }
  /** The Host is asking GitHub for a device code. */
  | { readonly phase: 'starting' }
  /** The user enters `code` at `url`; the Host waits for the authorization. */
  | { readonly phase: 'code'; readonly code: string; readonly url: string }
  /** The sign-in ended without an account; `unavailable` means the stream to the Host broke. */
  | { readonly phase: 'failed'; readonly reason: GitHubLoginFailureReason | 'unavailable'; readonly message: string }

/** A token sign-in or sign-out the Host refused, with its failure code and message. */
export interface GitHubActionError {
  readonly action: 'token' | 'disconnect'
  /** Remote failure code, or `unavailable` when the call did not reach the Host. */
  readonly code: string
  readonly message: string
}

/** What the GitHub card renders. */
export interface GitHubConnectorState {
  /** Latest status the Host returned; null until the first read lands. */
  readonly status: GitHubConnectorStatus | null
  /** Whether a status read is in flight. */
  readonly loading: boolean
  /** Whether the latest status read failed; an earlier status stays shown. */
  readonly loadFailed: boolean
  readonly login: GitHubLoginState
  /** The token sign-in or sign-out in flight. */
  readonly pending: 'token' | 'disconnect' | null
  readonly error: GitHubActionError | null
}

/** The Host face the controller reads. */
export interface GitHubConnectorSource {
  /** @returns the CLI status; a local read on the Host. */
  status(): Promise<RemoteResult<GitHubConnectorStatus>>
  /**
   * Sign in with a token.
   * @param token - the pasted personal access token.
   * @returns the status after signing in, or the Host's refusal.
   */
  connectWithToken(token: string): Promise<RemoteResult<GitHubConnectorStatus>>
  /** @returns the status after signing out, or the Host's refusal. */
  disconnect(): Promise<RemoteResult<GitHubConnectorStatus>>
  /**
   * Open a browser sign-in stream.
   * @param signal - aborting cancels the sign-in on the Host.
   * @returns the sign-in events.
   */
  browserLogin(signal: AbortSignal): AsyncIterable<GitHubBrowserLoginEvent>
}

/** The registration-side face the section and the plugin page inject. */
export interface GitHubConnectorFace {
  hooks: {
    /** Card snapshot bound by the renderer as useGithubConnector. */
    githubConnector: SnapshotStore<GitHubConnectorState>
  }
  /** Read the status; the card calls it when it opens and on retry. */
  load: () => void
  /** Start a browser sign-in, cancelling one already running. */
  connect: () => void
  /** Cancel the running browser sign-in. */
  cancelLogin: () => void
  /**
   * Sign in with a token.
   * @param token - the pasted token.
   * @returns whether the sign-in succeeded.
   */
  saveToken: (token: string) => Promise<boolean>
  /** Sign the account out. */
  disconnect: () => void
}

const IDLE: GitHubLoginState = { phase: 'idle' }

/**
 * Reads the status at most once at a time with one queued reread; a pushed
 * invalidation rereads only after the card first loaded, so nothing runs
 * `gh` on the Host before the user opens the page.
 */
export class GitHubConnectorController {
  private readonly store = createSnapshotStore<GitHubConnectorState>({
    status: null, loading: false, loadFailed: false, login: IDLE, pending: null, error: null,
  })
  private started = false
  private queued = false
  private disposed = false
  private login: AbortController | undefined
  private readonly face: GitHubConnectorFace

  /** @param source - the Host face. */
  constructor(private readonly source: GitHubConnectorSource) {
    this.face = {
      hooks: { githubConnector: this.store },
      load: () => { this.load() },
      connect: () => { this.connect() },
      cancelLogin: () => { this.cancelLogin() },
      saveToken: token => this.saveToken(token),
      disconnect: () => { void this.disconnect() },
    }
  }

  /** @returns the face the slot registrations inject. */
  inject(): GitHubConnectorFace {
    return this.face
  }

  /** Read the status now, or queue one reread behind the running read. */
  load(): void {
    this.started = true
    if (this.disposed) return
    if (this.store.getSnapshot().loading) {
      this.queued = true
      return
    }
    this.patch({ loading: true })
    void this.read()
  }

  /** Reread after a pushed change or a reconnect, once the card has loaded. */
  invalidate(): void {
    if (this.started) this.load()
  }

  /** Start a browser sign-in; a running one is cancelled first. */
  connect(): void {
    if (this.disposed) return
    this.login?.abort()
    const controller = new AbortController()
    this.login = controller
    this.patch({ login: { phase: 'starting' }, error: null })
    void this.follow(controller)
  }

  /** Cancel the running browser sign-in. */
  cancelLogin(): void {
    this.login?.abort()
    this.login = undefined
    this.patch({ login: IDLE })
  }

  /**
   * Sign in with a token.
   * @param token - the pasted token; it is handed to the Host and not kept.
   * @returns whether the sign-in succeeded.
   */
  async saveToken(token: string): Promise<boolean> {
    this.patch({ pending: 'token', error: null })
    const result = await settle(this.source.connectWithToken(token))
    return this.finish('token', result)
  }

  /**
   * Sign the account out.
   * @returns whether the sign-out succeeded.
   */
  async disconnect(): Promise<boolean> {
    this.patch({ pending: 'disconnect', error: null })
    const result = await settle(this.source.disconnect())
    return this.finish('disconnect', result)
  }

  /** Stop publishing and cancel a running sign-in. */
  dispose(): void {
    this.disposed = true
    this.login?.abort()
  }

  private async read(): Promise<void> {
    do {
      this.queued = false
      const result = await settle(this.source.status())
      if (this.disposed) return
      this.patch(result.ok ? { status: result.value, loadFailed: false } : { loadFailed: true })
    } while (this.rereadQueued())
    this.patch({ loading: false })
  }

  /** Read through a method: the read awaited above may have queued a reread. */
  private rereadQueued(): boolean {
    return this.queued
  }

  private finish(action: 'token' | 'disconnect', result: Outcome): boolean {
    if (this.disposed) return result.ok
    if (result.ok) this.patch({ pending: null, status: result.value, loadFailed: false })
    else this.patch({ pending: null, error: { action, code: result.code, message: result.message } })
    return result.ok
  }

  private async follow(controller: AbortController): Promise<void> {
    const live = (): boolean => !controller.signal.aborted && !this.disposed
    try {
      for await (const event of this.source.browserLogin(controller.signal)) {
        if (!live()) return
        if (event.kind === 'code') {
          this.patch({ login: { phase: 'code', code: event.code, url: event.url } })
          continue
        }
        this.patch({ login: event.kind === 'connected' ? IDLE : { phase: 'failed', reason: event.reason, message: event.message } })
        this.load()
        return
      }
      if (live()) this.patch({ login: { phase: 'failed', reason: 'unavailable', message: '' } })
    } catch (error: unknown) {
      if (live()) this.patch({ login: { phase: 'failed', reason: 'unavailable', message: error instanceof Error ? error.message : String(error) } })
    } finally {
      if (this.login === controller) this.login = undefined
    }
  }

  private patch(update: Partial<GitHubConnectorState>): void {
    if (this.disposed) return
    this.store.set({ ...this.store.getSnapshot(), ...update })
  }
}

/** One settled Host call: the status, or the failure code and message. */
type Outcome =
  | { readonly ok: true; readonly value: GitHubConnectorStatus }
  | { readonly ok: false; readonly code: string; readonly message: string }

/** A transport rejection reads like a failed result with the `unavailable` code, so every caller handles one shape. */
async function settle(call: Promise<RemoteResult<GitHubConnectorStatus>>): Promise<Outcome> {
  try {
    const result = await call
    return result.ok ? result : { ok: false, code: result.error.code, message: result.error.message }
  } catch (error: unknown) {
    return { ok: false, code: 'unavailable', message: error instanceof Error ? error.message : String(error) }
  }
}
