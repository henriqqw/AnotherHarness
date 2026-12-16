/**
 * A scripted GitHub CLI behind a fake `ctx.subprocess`: the connector's only
 * external dependency. It keeps the CLI's sign-in state, answers the commands
 * the connector runs, and lets a spec drive a browser sign-in's stderr.
 */

import { PassThrough } from 'node:stream'
import type { Context } from '@squidharness/cordis'
import type {
  SubprocessHandle, SubprocessOutcome, SubprocessOutputReader, SubprocessSpawnSpec,
} from '@squidharness/squid-subprocess'

/** One scripted command answer. */
export interface Reply {
  readonly exitCode?: number | null
  readonly stdout?: string
  readonly stderr?: string
  /** `done` rejects with this error, as a spawn failure does. */
  readonly reject?: Error
  /** The command never exits until its signal aborts. */
  readonly hang?: boolean
}

/** A browser sign-in the spec drives. */
export interface LiveLogin {
  readonly spec: SubprocessSpawnSpec
  /** Write text to the command's stderr. */
  write(text: string): void
  /** End stderr and exit with `code`. */
  finish(code: number | null): void
  /** End stderr and reject `done`, as a provider failure does. */
  fail(error: Error): void
}

/** A valid fake token and one GitHub refuses. */
// Split so secret scanners do not read the fixtures as real tokens.
export const GOOD_TOKEN = ['ghp', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('_')
export const BAD_TOKEN = ['ghp', 'zyxwvutsrqponmlkjihgfedcba9876543210'].join('_')

/** The scripted CLI. */
export class FakeGh {
  /** The signed-in login, or null when signed out. */
  user: string | null = null
  gitProtocol: string | null = 'https'
  version = 'gh version 2.62.0 (2024-11-14)\nhttps://github.com/cli/cli/releases/tag/v2.62.0\n'
  /** Whether the CLI predates `gh auth logout --user`. */
  legacyLogout = false
  /** Executable lookup result; undefined reads as not installed. */
  executable: string | undefined = '/opt/gh/bin/gh'
  /** Answers by argument line, consulted before the built-in behavior. */
  readonly overrides = new Map<string, Reply>()
  /** Every spawn, in order. */
  readonly calls: SubprocessSpawnSpec[] = []
  /** Browser sign-ins in start order. */
  readonly live: LiveLogin[] = []
  private readonly waiters: Array<(login: LiveLogin) => void> = []

  /** The subprocess service face the connector reads. */
  readonly service = {
    resolveExecutable: (command: string, _env?: Readonly<Record<string, string>>, signal?: AbortSignal): Promise<string> => {
      this.lookups.push(command)
      signal?.throwIfAborted()
      return this.executable === undefined
        ? Promise.reject(new Error(`${command} not found`))
        : Promise.resolve(this.executable)
    },
    spawn: (spec: SubprocessSpawnSpec): SubprocessHandle => this.spawn(spec),
  }

  /** Commands looked up. */
  readonly lookups: string[] = []

  /**
   * Provide the fake as `ctx.subprocess`.
   * @param ctx - the spec's Context.
   */
  install(ctx: Context): void {
    ctx.provide('subprocess', this.service)
  }

  /** @returns the argument lines run so far, without the executable. */
  lines(): string[] {
    return this.calls.map(spec => spec.argv.slice(1).join(' '))
  }

  /** @returns the next browser sign-in to start. */
  nextLogin(): Promise<LiveLogin> {
    return new Promise((resolve) => { this.waiters.push(resolve) })
  }

  private spawn(spec: SubprocessSpawnSpec): SubprocessHandle {
    this.calls.push(spec)
    const args = spec.argv.slice(1)
    if (spec.stdio.stderr === 'pipe') return this.startLive(spec)
    const reply = this.overrides.get(args.join(' ')) ?? this.answer(args, spec)
    let done: Promise<SubprocessOutcome>
    if (reply.reject !== undefined) done = Promise.reject(reply.reject)
    else if (reply.hang === true) done = aborted(spec.signal)
    else done = Promise.resolve({ exitCode: reply.exitCode ?? 0, signal: null })
    // A spawn failure leaves no collected output behind.
    const collected = reply.reject === undefined ? { stdout: reader(reply.stdout ?? ''), stderr: reader(reply.stderr ?? '') } : {}
    return handleOf(done, collected, undefined)
  }

  private answer(args: readonly string[], spec: SubprocessSpawnSpec): Reply {
    const line = args.join(' ')
    if (line === '--version') return { stdout: this.version }
    if (line === 'config get --host github.com user') return this.configValue('user', this.user)
    if (line === 'config get --host github.com git_protocol') return this.configValue('git_protocol', this.gitProtocol)
    if (line === 'auth login --hostname github.com --git-protocol https --with-token') {
      const stdin = spec.stdio.stdin
      const token = typeof stdin === 'object' ? stdin.data.trim() : ''
      if (token !== GOOD_TOKEN) return { exitCode: 1, stderr: `error validating token: HTTP 401: Bad credentials (${token})\n` }
      this.user = 'octo-tester'
      return {}
    }
    if (line === 'auth setup-git --hostname github.com') return {}
    if (line.startsWith('auth logout --hostname github.com')) {
      if (this.legacyLogout && line.includes('--user')) return { exitCode: 1, stderr: 'unknown flag: --user\n' }
      this.user = null
      return { stderr: '✓ Logged out of github.com\n' }
    }
    throw new Error(`FakeGh: unexpected command ${line}`)
  }

  private configValue(key: string, value: string | null): Reply {
    return value === null ? { exitCode: 1, stderr: `could not find key "${key}"\n` } : { stdout: `${value}\n` }
  }

  private startLive(spec: SubprocessSpawnSpec): SubprocessHandle {
    const stderr = new PassThrough()
    const exit = Promise.withResolvers<SubprocessOutcome>()
    let settled = false
    const finish = (exitCode: number | null, signal: NodeJS.Signals | null = null): void => {
      if (settled) return
      settled = true
      stderr.end()
      exit.resolve({ exitCode, signal })
    }
    spec.signal?.addEventListener('abort', () => { finish(null, 'SIGTERM') }, { once: true })
    const login: LiveLogin = {
      spec,
      write: (text) => { stderr.write(text) },
      finish: (code) => { finish(code) },
      fail: (error) => {
        settled = true
        stderr.end()
        exit.reject(error)
      },
    }
    this.live.push(login)
    this.waiters.shift()?.(login)
    return handleOf(exit.promise, { stdout: reader('') }, stderr, () => { finish(null, 'SIGTERM') })
  }
}

function aborted(signal: AbortSignal | undefined): Promise<SubprocessOutcome> {
  return new Promise((resolve) => {
    signal?.addEventListener('abort', () => { resolve({ exitCode: null, signal: 'SIGTERM' }) }, { once: true })
  })
}

function reader(text: string): SubprocessOutputReader {
  return { readFrom: () => ({ text, nextOffset: text.length, lossy: false }) }
}

function handleOf(
  done: Promise<SubprocessOutcome>,
  collected: SubprocessHandle['collected'],
  stderr: PassThrough | undefined,
  terminate: () => void = () => {},
): SubprocessHandle {
  return {
    stdin: undefined, stdout: undefined, stderr, control: undefined, collected, done, terminate,
    waitForExit: async () => { await done.catch(() => undefined); return true },
  }
}
