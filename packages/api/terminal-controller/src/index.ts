/** Session-owned user terminals with the execution environment's system-user permissions. */
import type { Context, Volatile } from '@squidharness/cordis'
import z from '@squidharness/schemastery'
import type { Agent } from '@squidharness/squid-agent'
import type { SessionId } from '@squidharness/squid-session'
import type {} from '@squidharness/squid-sandbox-policy'
import type {} from '@squidharness/squid-working-directory'
import { Remote, RemoteError, TypertRemoteService } from '@squidharness/squid-typert-protocol'
import { discoverShells, resolveShell } from './shells.ts'
import { detectProfiles, mergeProfiles, verifyConfiguredProfile } from './profiles.ts'
import { AgentTerminals } from './agent-terminals.ts'
// Type-only: the optional ctx.terminals Context merge (the agent's own PTY sessions).
import type {} from '@squidharness/squid-terminal'
import type { TerminalProfileConfig } from './profiles.ts'
import { BrowserTerminal } from './terminal.ts'
import { TerminalRetention } from './retention.ts'
import type {
  TerminalShell, TerminalAttachmentId, TerminalCreateRequest, TerminalEnvironment, TerminalFrame, TerminalProfile,
  TerminalProfiles, TerminalRetentionFrame, AgentTerminalInfo,
  WebTerminalId, WebTerminalInfo,
} from './types.ts'

export type * from './types.ts'
export type { TerminalProfileConfig } from './profiles.ts'

declare module '@squidharness/cordis' {
  interface Context {
    /** Interactive user terminals, separate from the Agent terminal tool registry. */
    terminalController: TerminalController
  }
}

/** Deployment limits and an optional shell profile. */
export interface Config {
  /** Explicit shell profile; omission uses the execution environment's default shell. */
  readonly shell?: {
    /** Executable path or PATH name, verified by the subprocess provider. */
    path: string
    /** User-visible profile name. */
    name: string
    /** Arguments passed to the interactive shell. */
    args: string[]
  } | undefined
  /** Executable names or paths checked for the new-terminal shell selector. */
  readonly shellCandidates: string[]
  /** User-defined terminal profiles; an entry replaces a detected profile with the same id. */
  readonly profiles: TerminalProfileConfig[]
  /** Detect the execution environment's shells, WSL distributions, and interop shells. */
  readonly detectProfiles: boolean
  /** Profile identity opened by the plain new-terminal action; editable from Settings. */
  readonly defaultProfile?: Volatile<string | undefined> | undefined
  /** Maximum retained terminals and pending allocations per Session. */
  readonly maxTerminals: number
  /** Maximum terminal width in columns. */
  readonly maxCols: number
  /** Maximum terminal height in rows. */
  readonly maxRows: number
  /** Screen history rows retained for reconnecting clients. */
  readonly scrollback: number
  /** Maximum queued UTF-8 frame bytes per output follower before disconnection. */
  readonly maxBufferedBytes: number
  /** Maximum UTF-8 bytes in one input request. */
  readonly maxInputBytes: number
  /** Provider process-termination grace period in milliseconds. */
  readonly disposeGraceMs: number
  /** Continuous confirmed idle time without window holds before reclamation; zero disables reclamation. */
  readonly unattendedTimeoutMs: number
  /** Interval between unattended shell and process observations. */
  readonly activityPollIntervalMs: number
  /** Delay before retrying failed owned terminal cleanup. */
  readonly cleanupRetryMs: number
}

/** Config as written in a profile: the default profile is a plain identity there. */
export type ConfigInput = Omit<Config, 'defaultProfile'> & { readonly defaultProfile?: string | undefined }

interface TerminalAllocation {
  info: WebTerminalInfo
  readonly cleanup: TerminalRetention
}

interface OwnedSession {
  readonly lifetime: AbortController
  readonly closedIds: Set<WebTerminalId>
  cleanup?: Promise<void>
  readonly terminals: Map<WebTerminalId, BrowserTerminal>
  readonly pending: Map<WebTerminalId, Promise<BrowserTerminal>>
  readonly allocations: Map<WebTerminalId, TerminalAllocation>
}

/** Typed Remote control of transient Session-owned terminal processes. */
export class TerminalController extends TypertRemoteService {
  static inject = ['subprocess', 'sandboxPolicy', 'workingDirectory', 'typert']
  static Config: z<ConfigInput, Config> = z.object({
    shell: z.union([z.object({
      path: z.string().required(), name: z.string().required(), args: z.array(z.string()).default([]),
    }), z.const(undefined)]),
    shellCandidates: z.array(z.string().min(1)).default(['zsh', 'bash', 'fish', 'pwsh', 'powershell', 'cmd']),
    profiles: z.array(z.object({
      id: z.string().pattern(/^[\w-]{1,64}$/u).required(),
      name: z.string().min(1).required(),
      path: z.string().min(1).required(),
      args: z.array(z.string()),
      env: z.dict(z.string()),
      icon: z.union(['bash', 'zsh', 'fish', 'pwsh', 'cmd', 'wsl', 'git', 'terminal'] as const),
    })).default([]),
    detectProfiles: z.boolean().default(true),
    defaultProfile: z.string().volatile(),
    maxTerminals: z.number().step(1).min(1).default(8),
    maxCols: z.number().step(1).min(2).default(500),
    maxRows: z.number().step(1).min(1).default(200),
    scrollback: z.number().step(1).min(0).default(1000),
    maxBufferedBytes: z.number().step(1).min(1024).default(2 * 1024 * 1024),
    maxInputBytes: z.number().step(1).min(1).default(64 * 1024),
    disposeGraceMs: z.number().step(1).min(1).default(1000),
    unattendedTimeoutMs: z.number().step(1).min(0).max(Number.MAX_SAFE_INTEGER).default(7_200_000),
    activityPollIntervalMs: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(30_000),
    cleanupRetryMs: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(60_000),
  }) as z<ConfigInput, Config>

  private readonly owners = new Map<SessionId, OwnedSession>()
  private readonly lifetime = new AbortController()
  private readonly agentTerminals: AgentTerminals

  /**
   * @param ctx - Host context carrying typed Remote and execution providers.
   * @param config - validated terminal limits and optional shell profile.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'terminalController', { namespace: 'terminal' })
    this.agentTerminals = new AgentTerminals(config.maxBufferedBytes)
    ctx.effect(() => async () => {
      this.lifetime.abort(new Error('Terminal controller disposed'))
      const results = await Promise.allSettled([...this.owners].map(([id, owner]) => this.disposeOwner(id, owner)))
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason as unknown)
      if (errors.length > 0) throw new AggregateError(errors, 'Browser terminal cleanup failed')
    }, 'terminal-controller.processes')
  }

  /**
   * Read the Session's current directory and terminal limits without filesystem validation or shell lookup.
   * @param agent - Session owner supplied by the Gateway.
   * @param signal - request cancellation.
   * @returns the logged current directory and terminal limits; retained terminals keep their own process directories.
   */
  @Remote
  environment(agent: Agent, signal: AbortSignal): TerminalEnvironment {
    signal.throwIfAborted()
    const { workingDirectory } = this.execution(agent)
    return { cwd: workingDirectory.get(agent.session),
      maxInputBytes: this.config.maxInputBytes, maxCols: this.config.maxCols,
      maxRows: this.config.maxRows, scrollback: this.config.scrollback }
  }

  /**
   * Discover installed shells in the Session's execution environment.
   * @param agent - Session owner supplied by the Gateway.
   * @param signal - request cancellation.
   * @returns verified profiles, with the configured or system default first.
   */
  @Remote
  shells(agent: Agent, signal: AbortSignal): Promise<TerminalShell[]> {
    signal.throwIfAborted()
    return discoverShells(this.execution(agent).subprocess, this.config.shell, this.config.shellCandidates, signal)
  }

  /**
   * List the terminal profiles of the Session's execution environment and the default entry.
   * @param agent - Session owner supplied by the Gateway.
   * @param signal - request cancellation.
   * @returns detected and configured profiles, without their environments.
   */
  @Remote
  async profiles(agent: Agent, signal: AbortSignal): Promise<TerminalProfiles> {
    signal.throwIfAborted()
    const profiles = await this.resolveProfiles(agent, signal)
    const fallback = this.config.defaultProfile?.get()
    const defaultProfileId = fallback !== undefined && profiles.some(profile => profile.id === fallback) ? fallback : undefined
    return {
      profiles: profiles.map(({ env: _env, ...view }) => view),
      ...defaultProfileId === undefined ? {} : { defaultProfileId },
    }
  }

  /**
   * List the agent's own PTY sessions in this Session.
   * @param agent - Session owner supplied by the Gateway.
   * @returns one entry per agent terminal; none without a terminal service.
   */
  @Remote
  agentList(agent: Agent): AgentTerminalInfo[] {
    return this.agentTerminals.list(this.terminals(agent), agent)
  }

  /**
   * Watch one agent terminal live: its retained screen, then output and control changes.
   * @param agent - Session owner supplied by the Gateway.
   * @param terminalId - the agent PTY session.
   * @param signal - stream cancellation; never stops the session.
   * @returns the screen followed by ordered output and state frames.
   */
  @Remote({ mode: 'stream' })
  followAgent(agent: Agent, terminalId: string, signal: AbortSignal): AsyncIterable<TerminalFrame> {
    return this.agentTerminals.follow(this.requireTerminals(agent), agent, terminalId, signal)
  }

  /**
   * Take the keyboard of an agent terminal; the agent's sends are refused until control returns.
   * @param agent - Session owner supplied by the Gateway.
   * @param terminalId - the agent PTY session.
   */
  @Remote
  takeOverAgent(agent: Agent, terminalId: string): void {
    this.agentTerminals.takeOver(this.requireTerminals(agent), agent, terminalId)
  }

  /**
   * Return the keyboard of an agent terminal to the agent.
   * @param agent - Session owner supplied by the Gateway.
   * @param terminalId - the agent PTY session.
   */
  @Remote
  giveBackAgent(agent: Agent, terminalId: string): void {
    this.agentTerminals.giveBack(this.requireTerminals(agent), agent, terminalId)
  }

  /**
   * Type into an agent terminal the user controls.
   * @param agent - Session owner supplied by the Gateway.
   * @param terminalId - the agent PTY session.
   * @param data - raw input, including control characters.
   * @returns after the backend accepts the input.
   */
  @Remote
  async writeAgent(agent: Agent, terminalId: string, data: string): Promise<void> {
    if (Buffer.byteLength(data, 'utf8') > this.config.maxInputBytes) throw new Error('Terminal input exceeds the configured limit')
    await this.agentTerminals.write(this.requireTerminals(agent), agent, terminalId, data)
  }

  /**
   * List retained terminals without resolving or activating an Agent.
   * @param sessionId - displayed Session identity, including offline history.
   * @returns terminals retained for this Host lifetime.
   */
  @Remote
  list(sessionId: SessionId): WebTerminalInfo[] {
    const owner = this.owners.get(sessionId)
    if (owner === undefined) return []
    return [...owner.terminals.values(), ...owner.allocations.values()].map(terminal => terminal.info)
  }

  /**
   * Allocate a user shell once for a caller-generated identity, without Agent sandbox or approval restrictions.
   * @param agent - Session owner supplied by the Gateway.
   * @param request - initial dimensions and idempotency identity.
   * @param signal - allocation cancellation; committed terminals survive disconnection.
   * @returns the existing or newly committed terminal.
   */
  @Remote
  async create(agent: Agent, request: TerminalCreateRequest, signal: AbortSignal): Promise<WebTerminalInfo> {
    this.lifetime.signal.throwIfAborted()
    if (!/^[\w-]{1,128}$/u.test(request.id)) throw new Error('Invalid terminal identity')
    this.dimensions(request.cols, request.rows)
    const owner = this.owner(agent)
    owner.lifetime.signal.throwIfAborted()
    this.requireOpen(owner, request.id)
    const existing = owner.terminals.get(request.id)
    if (existing !== undefined) return existing.info
    const pending = owner.pending.get(request.id)
    if (pending !== undefined) {
      const terminal = await pending
      this.requireOpen(owner, request.id)
      return terminal.info
    }
    if (new Set([...owner.terminals.keys(), ...owner.pending.keys(), ...owner.allocations.keys()]).size >= this.config.maxTerminals) throw new RemoteError('terminal/limit-reached', 'Session terminal limit reached', { limit: this.config.maxTerminals })
    const allocation = this.spawn(agent, owner, request, AbortSignal.any([signal, this.lifetime.signal, owner.lifetime.signal]))
    owner.pending.set(request.id, allocation)
    try {
      const terminal = await allocation
      owner.terminals.set(request.id, terminal)
      owner.allocations.delete(request.id)
      terminal.monitor(this.config, () => { owner.closedIds.add(request.id) }, () => {
        owner.terminals.delete(request.id)
      }, (error) => { this.ctx.logger.error('Browser terminal cleanup failed', error) })
      this.requireOpen(owner, request.id)
      return terminal.info
    } finally {
      owner.pending.delete(request.id)
    }
  }

  /**
   * Retain an existing terminal for a window without activating its Agent or taking input control.
   * @param sessionId - owning Session identity, including an inactive saved layout.
   * @param id - retained Host terminal identity.
   * @param signal - physical Remote stream cancellation.
   * @returns a hold acknowledgement followed by an open lifetime stream.
   */
  @Remote({ mode: 'stream' })
  retain(sessionId: SessionId, id: WebTerminalId, signal: AbortSignal): AsyncIterable<TerminalRetentionFrame> {
    const owner = this.owners.get(sessionId)
    const terminal = owner?.terminals.get(id)
    if (terminal === undefined || owner?.closedIds.has(id) === true || owner?.lifetime.signal.aborted === true) {
      throw new RemoteError('terminal/unavailable', 'Terminal is closing or unavailable', {})
    }
    return terminal.retain(signal)
  }

  /**
   * Attach to a terminal without binding its process lifetime to the transport.
   * @param agent - Session owner supplied by the Gateway.
   * @param id - terminal identity.
   * @param attachmentId - new exclusive input attachment.
   * @param signal - physical stream cancellation.
   * @returns screen recovery followed by output and metadata changes.
   */
  @Remote({ mode: 'stream' })
  follow(agent: Agent, id: WebTerminalId, attachmentId: TerminalAttachmentId, signal: AbortSignal): AsyncIterable<TerminalFrame> {
    if (!/^[\w-]{1,128}$/u.test(attachmentId)) throw new Error('Invalid terminal attachment identity')
    return this.terminal(agent, id).follow(attachmentId, signal)
  }

  /**
   * Deliver raw input, including Tab completion and control characters.
   * @param agent - Session owner supplied by the Gateway.
   * @param id - terminal identity.
   * @param attachmentId - current writable attachment.
   * @param data - input bytes represented as UTF-8 text.
   * @returns after provider input acceptance.
   */
  @Remote
  async write(agent: Agent, id: WebTerminalId, attachmentId: TerminalAttachmentId, data: string): Promise<void> {
    if (Buffer.byteLength(data, 'utf8') > this.config.maxInputBytes) throw new Error('Terminal input exceeds the configured limit')
    await this.terminal(agent, id).write(attachmentId, data)
  }

  /**
   * Update the dimensions of the PTY and recovery screen.
   * @param agent - Session owner supplied by the Gateway.
   * @param id - terminal identity.
   * @param attachmentId - current writable attachment.
   * @param cols - column count.
   * @param rows - row count.
   * @returns after the resize completes.
   */
  @Remote
  async resize(agent: Agent, id: WebTerminalId, attachmentId: TerminalAttachmentId, cols: number, rows: number): Promise<void> {
    this.dimensions(cols, rows)
    await this.terminal(agent, id).resize(attachmentId, cols, rows)
  }

  /**
   * Rename a terminal without changing its shell.
   * @param agent - Session owner supplied by the Gateway.
   * @param id - terminal identity.
   * @param title - nonempty display title, at most 120 characters.
   */
  @Remote
  rename(agent: Agent, id: WebTerminalId, title: string): void {
    if (title.trim().length === 0 || title.length > 120) throw new Error('Terminal title must contain 1–120 characters')
    this.terminal(agent, id).rename(title.trim())
  }

  /**
   * Close an identity to future creation and kill its process range; repeated closes succeed.
   * @param agent - Session owner supplied by the Gateway.
   * @param id - terminal identity.
   * @returns after provider cleanup succeeds. A failure retains the terminal for retry.
   */
  @Remote
  async close(agent: Agent, id: WebTerminalId): Promise<void> {
    const owner = this.owner(agent)
    owner.closedIds.add(id)
    // create publishes the allocation before this wait settles; close owns it even if create then rejects.
    await owner.pending.get(id)?.catch(() => { /* Creation reports its failure; close still owns any allocated process. */ })
    const terminal = owner.terminals.get(id)
    if (terminal !== undefined) {
      await terminal.close()
      owner.terminals.delete(id)
    } else {
      const allocation = owner.allocations.get(id)
      if (allocation === undefined) return
      await allocation.cleanup.close()
      owner.allocations.delete(id)
    }
  }

  private owner(agent: Agent): OwnedSession {
    let owner = this.owners.get(agent.id)
    if (owner === undefined) {
      owner = { terminals: new Map(), pending: new Map(), allocations: new Map(), closedIds: new Set(), lifetime: new AbortController() }
      this.owners.set(agent.id, owner)
      const owned = owner
      agent.ctx.effect(() => async () => { await this.disposeOwner(agent.id, owned) }, 'terminal-controller.owner')
    }
    return owner
  }

  private disposeOwner(id: SessionId, owner: OwnedSession): Promise<void> {
    if (owner.cleanup !== undefined) return owner.cleanup
    owner.lifetime.abort(new Error('Terminal Session owner disposed'))
    owner.cleanup = (async () => {
      await Promise.allSettled(owner.pending.values())
      const results = await Promise.allSettled([
        ...[...owner.terminals.values()].map(terminal => terminal.dispose()),
        ...[...owner.allocations.values()].map(allocation => allocation.cleanup.dispose()),
      ])
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason as unknown)
      if (errors.length > 0) throw new AggregateError(errors, 'Session terminal cleanup failed')
      owner.terminals.clear()
      owner.allocations.clear()
      this.owners.delete(id)
    })().catch((error: unknown) => { delete owner.cleanup; throw error })
    return owner.cleanup
  }

  private terminal(agent: Agent, id: WebTerminalId): BrowserTerminal {
    const terminal = this.owners.get(agent.id)?.terminals.get(id)
    if (terminal === undefined) throw new RemoteError('terminal/unavailable', 'Terminal no longer exists in this Session', {})
    this.requireOpen(this.owners.get(agent.id) as OwnedSession, id)
    return terminal
  }

  private requireOpen(owner: OwnedSession, id: WebTerminalId): void {
    if (owner.closedIds.has(id)) throw new RemoteError('terminal/unavailable', 'Terminal was closed in this Session', {})
  }

  private dimensions(cols: number, rows: number): void {
    if (!Number.isSafeInteger(cols) || cols < 2 || cols > this.config.maxCols
      || !Number.isSafeInteger(rows) || rows < 1 || rows > this.config.maxRows) throw new Error('Terminal dimensions exceed the configured limits')
  }

  private terminals(agent: Agent): Context['terminals'] | undefined {
    return agent.ctx.get('terminals') ?? this.ctx.get('terminals')
  }

  private requireTerminals(agent: Agent): Context['terminals'] {
    const terminals = this.terminals(agent)
    if (terminals === undefined) throw new RemoteError('terminal/unavailable', 'This deployment runs no agent terminals', {})
    return terminals
  }

  private execution(agent: Agent): { subprocess: Context['subprocess']; sandboxPolicy: Context['sandboxPolicy']; workingDirectory: Context['workingDirectory'] } {
    // The Agent context selects execution providers but does not inject consumer services.
    const subprocess = agent.ctx.get('subprocess')
    const sandboxPolicy = agent.ctx.get('sandboxPolicy')
    if (subprocess === undefined || sandboxPolicy === undefined) throw new Error('The Session execution environment requires subprocess and sandbox policy providers')
    const workingDirectory = agent.ctx.get('workingDirectory')
    if (workingDirectory === undefined) throw new Error('The Session execution environment requires a working-directory provider')
    return { subprocess, sandboxPolicy, workingDirectory }
  }

  private async resolveProfiles(agent: Agent, signal: AbortSignal): Promise<TerminalProfile[]> {
    const { subprocess, workingDirectory } = this.execution(agent)
    const cwd = workingDirectory.get(agent.session)
    const [detected, candidates, configured] = await Promise.all([
      this.config.detectProfiles ? detectProfiles(subprocess, cwd, signal) : Promise.resolve([]),
      discoverShells(subprocess, this.config.shell, this.config.shellCandidates, signal),
      Promise.all(this.config.profiles.map(profile => verifyConfiguredProfile(subprocess, profile, signal))),
    ])
    return mergeProfiles({
      configuredShell: this.config.shell === undefined ? undefined : candidates[0],
      detected,
      candidates,
      configured: configured.filter(profile => profile !== undefined),
    })
  }

  private async selectShell(
    agent: Agent, request: TerminalCreateRequest, signal: AbortSignal,
  ): Promise<TerminalShell & { env?: Readonly<Record<string, string>> }> {
    const { subprocess } = this.execution(agent)
    const profileId = request.profileId ?? (request.shellPath === undefined ? this.config.defaultProfile?.get() : undefined)
    if (profileId !== undefined) {
      const profile = (await this.resolveProfiles(agent, signal)).find(candidate => candidate.id === profileId)
      if (profile !== undefined) {
        const { source: _source, ...shell } = profile
        return shell
      }
      if (request.profileId !== undefined) {
        throw new RemoteError('terminal/profile-unavailable', `Terminal profile "${profileId}" is not available in this execution environment`, { profileId })
      }
    }
    if (request.shellPath === undefined) return resolveShell(subprocess, this.config.shell, signal)
    const shell = (await this.shells(agent, signal)).find(candidate => candidate.path === request.shellPath)
    if (shell === undefined) throw new Error('Selected shell is not available in this execution environment')
    return shell
  }

  private async spawn(agent: Agent, owner: OwnedSession, request: TerminalCreateRequest, signal: AbortSignal): Promise<BrowserTerminal> {
    const { subprocess, workingDirectory } = this.execution(agent)
    const cwd = await workingDirectory.ensure(agent, signal)
    const { env: profileEnv, ...shell } = await this.selectShell(agent, request, signal)
    const handle = await subprocess.spawnTerminal({
      argv: [shell.path, ...shell.args], cwd, cols: request.cols, rows: request.rows,
      terminalType: 'xterm-256color', env: { ...profileEnv, SQUID_SESSION_ID: agent.id },
      shellActivity: true,
      graceMs: this.config.disposeGraceMs, signal,
    })
    const info: WebTerminalInfo = {
      id: request.id, shell, title: shell.name, cwd,
      cols: request.cols, rows: request.rows, state: 'running', exitCode: null,
    }
    try {
      signal.throwIfAborted()
      return new BrowserTerminal(handle, info, this.config.scrollback, this.config.maxBufferedBytes)
    } catch (error) {
      const cleanup = new TerminalRetention(this.config, handle.inspectActivity.bind(handle), async () => {
        owner.closedIds.add(request.id)
        await handle.terminate()
        owner.allocations.delete(request.id)
      }, (cleanupError) => { this.ctx.logger.error('Browser terminal allocation cleanup failed', cleanupError) })
      owner.allocations.set(request.id, {
        info: { ...info, state: 'failed', error: error instanceof Error ? error.message : String(error) }, cleanup,
      })
      try {
        await cleanup.close()
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Terminal allocation cleanup failed')
      }
      throw error
    }
  }
}

/** Browser terminal service plugin. */
export default TerminalController
