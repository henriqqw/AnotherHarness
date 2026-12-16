/**
 * GitHub connector Host service: serves the `githubConnector` Remote namespace
 * that Settings → Connectors uses to sign the GitHub CLI (`gh`) in and out of
 * github.com. The CLI keeps the token in its own credential store, and
 * `gh auth setup-git` makes `git` authenticate through it, so the agent's own
 * `git push` and `gh pr create` work from chat without any token entering the
 * agent's environment. While the connector has seen a signed-in account it
 * also offers the bundled `github` skill through the skill registry.
 *
 * Nothing here runs at startup or in the background: every command runs for
 * one Remote call. Status reads are local (`gh --version`, `gh config get`);
 * only a sign-in contacts GitHub.
 *
 * @module @squidharness/squid-api-github-connector
 */

import { access, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { Context } from '@squidharness/cordis'
import z from '@squidharness/schemastery'
import type { SkillProviderControl } from '@squidharness/squid-skill'
import type {} from '@squidharness/squid-subprocess'
import { Remote, RemoteError, TypertRemoteService } from '@squidharness/squid-typert-protocol'
import { failureMessage, GhRunner, GITHUB_HOST, parseDeviceCode, parseGhVersion } from './gh.ts'
import { githubSkillProvider } from './skill.ts'
import type { GitHubAccount, GitHubBrowserLoginEvent, GitHubConnectorStatus, GitHubLoginFailureReason } from './types.ts'

export type * from './types.ts'

/** Plugin config. */
export interface Config {
  /** GitHub CLI executable: a bare name looked up on PATH, or an absolute path. */
  command: string
  /** Deadline of one status, token sign-in, or sign-out command. */
  timeoutMs: number
  /** Longest a browser sign-in waits for the user to authorize the device code. */
  loginTimeoutMs: number
  /** OAuth scopes a browser sign-in requests and a pasted token needs. */
  loginScopes: string[]
  /**
   * Absolute file recording that the connector saw a signed-in account; the
   * bundled `github` skill is offered while it exists. Without it the skill is
   * never offered.
   */
  stateFile?: string
}

export const Config: z<Config> = z.object({
  command: z.string().min(1).default('gh')
    .description('GitHub CLI executable: a bare name looked up on PATH, or an absolute path.'),
  timeoutMs: z.natural().min(1_000).default(30_000)
    .description('Deadline in milliseconds of one status, token sign-in, or sign-out command.'),
  loginTimeoutMs: z.natural().min(60_000).default(900_000)
    .description('Longest a browser sign-in waits for the user, in milliseconds; GitHub device codes expire after 15 minutes.'),
  loginScopes: z.array(z.string().pattern(/^[a-z][a-z_:]*$/)).default(['repo', 'read:org', 'workflow'])
    .description('OAuth scopes a browser sign-in requests and a pasted token needs.'),
  stateFile: z.string().min(1)
    .description('Absolute file recording that the connector saw a signed-in account; the bundled github skill is offered while it exists.'),
})

/** Bytes of sign-in output kept while waiting for the device code. */
const LOGIN_OUTPUT_MAX_CHARS = 16_384

/** Longest accepted token; GitHub tokens are far shorter. */
const TOKEN_MAX_LENGTH = 1_024

declare module '@squidharness/cordis' {
  interface Context {
    /** Host owner of the `githubConnector` Remote namespace. */
    githubConnector: GitHubConnector
  }
}

/**
 * The `githubConnector` Remote service. One browser sign-in runs at a time: a
 * new one cancels the previous one. `github-connector/changed` is emitted only
 * after a sign-in or sign-out changed the CLI's account.
 */
export class GitHubConnector extends TypertRemoteService {
  static inject = ['subprocess']

  static Config: z<Config> = Config

  private readonly gh: GhRunner
  private readonly lifetime = new AbortController()
  private login: AbortController | undefined
  private skillControl: SkillProviderControl | undefined

  /**
   * @param ctx - Host context owning the subprocess seam; a skill registry, when present, receives the `github` skill.
   * @param config - validated configuration.
   * @throws Error when `command` is a relative path or `stateFile` is not absolute.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'githubConnector')
    if (/[\\/]/.test(config.command) && !isAbsolute(config.command)) {
      throw new Error(`github-connector: command must be a bare name or an absolute path, got ${JSON.stringify(config.command)}`)
    }
    if (config.stateFile !== undefined && !isAbsolute(config.stateFile)) {
      throw new Error(`github-connector: stateFile must be an absolute path, got ${JSON.stringify(config.stateFile)}`)
    }
    this.gh = new GhRunner(ctx, { command: config.command, timeoutMs: config.timeoutMs })
    ctx.effect(() => () => { this.lifetime.abort(new Error('github-connector is stopping')) }, 'github-connector: command lifetime')
    ctx.inject(['skills'], (scope) => {
      scope.skills.registerProvider((control) => {
        this.skillControl = control
        return githubSkillProvider(() => this.offered())
      })
    })
  }

  /**
   * Read whether the GitHub CLI is installed and which github.com account it is signed in with.
   * Runs only local commands; nothing is sent to GitHub.
   * @param signal - caller lifetime.
   * @returns the CLI status.
   */
  @Remote
  async status(signal: AbortSignal): Promise<GitHubConnectorStatus> {
    const scope = this.scope(signal)
    const gh = await this.gh.resolve(scope)
    if (gh === undefined) {
      await this.remember(false)
      return { cli: 'missing' }
    }
    return this.read(gh, scope)
  }

  /**
   * Sign the CLI in with a personal access token, then make `git` authenticate through it.
   * The token goes to `gh` on stdin only; no log, error, or result carries it.
   * @param token - a GitHub personal access token.
   * @param signal - caller lifetime.
   * @returns the status after signing in.
   * @throws RemoteError `gateway/bad-request` for an empty or multi-line token, `github/cli-missing`,
   *   `github/login-failed` when `gh` refuses the token, `github/git-setup-failed` when `gh auth setup-git` fails.
   */
  @Remote
  async connectWithToken(token: string, signal: AbortSignal): Promise<GitHubConnectorStatus> {
    const value = token.trim()
    if (value === '' || /\s/.test(value) || value.length > TOKEN_MAX_LENGTH) {
      throw new RemoteError('gateway/bad-request', 'githubConnector.connectWithToken needs one non-empty token without spaces', {})
    }
    const scope = this.scope(signal)
    const gh = await this.require(scope)
    const login = await this.gh.run(gh, ['auth', 'login', '--hostname', GITHUB_HOST, '--git-protocol', 'https', '--with-token'], {
      stdin: `${value}\n`, signal: scope,
    })
    if (login.exitCode !== 0) {
      throw new RemoteError('github/login-failed', this.failure(login, 'gh auth login failed', value), {})
    }
    const setup = await this.setupGit(gh, scope)
    if (setup !== undefined) {
      this.changed()
      throw new RemoteError('github/git-setup-failed', setup, {})
    }
    const status = await this.read(gh, scope)
    this.changed()
    return status
  }

  /**
   * Sign the CLI in through GitHub's device flow: the stream yields the one-time
   * code and the page to enter it on, then waits until the user authorizes it,
   * the code expires, or the caller cancels. Cancelling stops `gh`.
   * @param signal - stream lifetime.
   * @returns the code, then `connected` or `failed`; nothing more after a cancellation.
   */
  @Remote({ mode: 'stream' })
  async *beginBrowserLogin(signal: AbortSignal): AsyncIterable<GitHubBrowserLoginEvent> {
    this.login?.abort(new Error('a newer GitHub sign-in started'))
    const own = new AbortController()
    this.login = own
    const scope = AbortSignal.any([this.scope(signal), own.signal])
    try {
      const gh = await this.gh.resolve(scope)
      if (gh === undefined) {
        yield failed('cli-missing', '')
        return
      }
      const deadline = AbortSignal.timeout(this.config.loginTimeoutMs)
      const handle = this.gh.start(gh, [
        'auth', 'login', '--hostname', GITHUB_HOST, '--git-protocol', 'https', '--web', '--scopes', this.config.loginScopes.join(','),
      ], AbortSignal.any([scope, deadline]))
      let text = ''
      let outcome: { exitCode: number | null }
      try {
        let prompted = false
        // oxlint-disable-next-line typescript/no-non-null-assertion -- the runner pipes stderr for a started command.
        for await (const chunk of readText(handle.stderr!)) {
          text = (text + chunk).slice(-LOGIN_OUTPUT_MAX_CHARS)
          const prompt = prompted ? undefined : parseDeviceCode(text)
          if (prompt !== undefined) {
            prompted = true
            yield { kind: 'code', code: prompt.code, url: prompt.url }
          }
        }
        outcome = await handle.done.catch(() => ({ exitCode: null }))
      } finally {
        handle.terminate()
        await handle.done.catch(() => undefined)
      }
      if (scope.aborted) return
      if (deadline.aborted) {
        yield failed('timeout', '')
        return
      }
      if (outcome.exitCode !== 0) {
        yield failed('login-failed', failureMessage(text))
        return
      }
      const setup = await this.setupGit(gh, scope)
      if (setup !== undefined) {
        this.changed()
        yield failed('git-setup-failed', setup)
        return
      }
      const account = await this.account(gh, scope)
      await this.remember(account !== null)
      this.changed()
      yield account === null ? failed('login-failed', '') : { kind: 'connected', account }
    } finally {
      if (this.login === own) this.login = undefined
    }
  }

  /**
   * Sign the CLI's github.com account out. On a CLI with several accounts the
   * active one is signed out; the git credential helper stays configured and
   * finds no token afterwards.
   * @param signal - caller lifetime.
   * @returns the status after signing out.
   * @throws RemoteError `github/cli-missing`, or `github/logout-failed` when `gh` refuses.
   */
  @Remote
  async disconnect(signal: AbortSignal): Promise<GitHubConnectorStatus> {
    const scope = this.scope(signal)
    const gh = await this.require(scope)
    const account = await this.account(gh, scope)
    if (account !== null) {
      const base = ['auth', 'logout', '--hostname', GITHUB_HOST]
      let result = await this.gh.run(gh, [...base, '--user', account.login], { signal: scope })
      // CLIs before multi-account support have no --user flag and sign the one account out.
      if (result.exitCode !== 0 && /unknown flag/i.test(result.stderr)) result = await this.gh.run(gh, base, { signal: scope })
      if (result.exitCode !== 0) throw new RemoteError('github/logout-failed', this.failure(result, 'gh auth logout failed'), {})
    }
    const status = await this.read(gh, scope)
    if (account !== null) this.changed()
    return status
  }

  private scope(signal: AbortSignal): AbortSignal {
    return AbortSignal.any([signal, this.lifetime.signal])
  }

  private async require(signal: AbortSignal): Promise<string> {
    const gh = await this.gh.resolve(signal)
    if (gh === undefined) throw new RemoteError('github/cli-missing', 'the GitHub CLI (gh) is not installed', {})
    return gh
  }

  private async read(gh: string, signal: AbortSignal): Promise<GitHubConnectorStatus> {
    const [version, account] = await Promise.all([
      this.gh.run(gh, ['--version'], { signal }),
      this.account(gh, signal),
    ])
    await this.remember(account !== null)
    return { cli: 'available', version: parseGhVersion(version.stdout), account, loginScopes: [...this.config.loginScopes] }
  }

  private async account(gh: string, signal: AbortSignal): Promise<GitHubAccount | null> {
    const login = await this.configValue(gh, 'user', signal)
    if (login === null) return null
    return { login, host: GITHUB_HOST, gitProtocol: await this.configValue(gh, 'git_protocol', signal) }
  }

  private async configValue(gh: string, key: string, signal: AbortSignal): Promise<string | null> {
    const result = await this.gh.run(gh, ['config', 'get', '--host', GITHUB_HOST, key], { signal })
    const value = result.stdout.trim()
    return result.exitCode === 0 && value !== '' ? value : null
  }

  /** @returns the failure message, or undefined when `gh auth setup-git` succeeded. */
  private async setupGit(gh: string, signal: AbortSignal): Promise<string | undefined> {
    const result = await this.gh.run(gh, ['auth', 'setup-git', '--hostname', GITHUB_HOST], { signal })
    return result.exitCode === 0 ? undefined : this.failure(result, 'gh auth setup-git failed')
  }

  private failure(result: { readonly stderr: string; readonly timedOut: boolean }, fallback: string, secret?: string): string {
    if (result.timedOut) return `gh did not finish within ${this.config.timeoutMs} ms`
    const message = failureMessage(result.stderr, secret)
    return message === '' ? fallback : message
  }

  private changed(): void {
    this.ctx.emit('github-connector/changed')
  }

  private async offered(): Promise<boolean> {
    if (this.config.stateFile === undefined) return false
    try {
      await access(this.config.stateFile)
      return true
    } catch (_absent) {
      // No state file: the connector has not seen a signed-in account.
      return false
    }
  }

  /**
   * Record whether the CLI is signed in, and refresh the skill catalog when that changed.
   * A failed write is logged; the Remote call that observed the account still succeeds.
   */
  private async remember(connected: boolean): Promise<void> {
    const file = this.config.stateFile
    if (file === undefined || await this.offered() === connected) return
    try {
      if (connected) {
        await mkdir(dirname(file), { recursive: true })
        await writeFile(file, `${JSON.stringify({ version: 1, skill: 'github' })}\n`, { mode: 0o600 })
      } else {
        await rm(file, { force: true })
      }
    } catch (error: unknown) {
      this.ctx.logger.warn(`github-connector: could not update ${file}: ${String(error)}`)
      return
    }
    this.skillControl?.invalidate()
  }
}

export default GitHubConnector

function failed(reason: GitHubLoginFailureReason, message: string): GitHubBrowserLoginEvent {
  return { kind: 'failed', reason, message }
}

/** Decode a piped stream as text; a stream destroyed by termination simply ends. */
async function* readText(stream: AsyncIterable<unknown>): AsyncGenerator<string> {
  try {
    for await (const chunk of stream) yield String(chunk)
  } catch (_streamClosed) {
    // Terminating gh may destroy the pipe; the exit outcome reports what happened.
  }
}
