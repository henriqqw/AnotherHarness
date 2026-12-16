/**
 * The only place the catalog runs Git: executable resolution, hardened flags and
 * environment, bounded output, deadlines, and the streamed tree listing.
 */
import { homedir } from 'node:os'
import type { Context } from '@anotherharness/cordis'
import type { SubprocessOutcome } from '@anotherharness/ah-subprocess'
import { RemoteError } from '@anotherharness/ah-typert-protocol'
import type { TreeSpecials } from './bundle.ts'
import type { GitProtocol } from './types.ts'

/** Git settings from Config. */
export interface GitSettings {
  /** Directory `core.hooksPath` points at; it stays empty. */
  readonly hooksPath: string
  readonly allowedProtocols: readonly GitProtocol[]
  readonly timeoutMs: number
  readonly outputMaxBytes: number
}

/**
 * Environment layered onto the scrubbed parent: no prompt can open, LFS never
 * downloads, and messages stay in one locale. The user's credential helper and SSH
 * agent keep working non-interactively.
 */
export const GIT_ENV: Readonly<Record<string, string>> = {
  GIT_TERMINAL_PROMPT: '0',
  GCM_INTERACTIVE: 'never',
  GIT_ASKPASS: '',
  SSH_ASKPASS: '',
  SSH_ASKPASS_REQUIRE: 'never',
  GIT_LFS_SKIP_SMUDGE: '1',
  LC_ALL: 'C',
}

const GRACE_MS = 2_000

/**
 * Flags passed before every subcommand: only the allowed transports run (so `ext` and
 * `fd` never do), no hook runs, links are checked out as plain files, and no
 * file-system monitor starts.
 * @param settings - Git settings from Config.
 * @returns the `-c` arguments.
 */
export function hardeningArgs(settings: GitSettings): string[] {
  return [
    '-c', 'protocol.allow=never',
    ...settings.allowedProtocols.flatMap(protocol => ['-c', `protocol.${protocol}.allow=always`]),
    '-c', `core.hooksPath=${settings.hooksPath}`,
    '-c', 'core.symlinks=false',
    '-c', 'core.fsmonitor=false',
  ]
}

/** Runs Git for one refresh. */
export class GitRunner {
  /**
   * @param ctx - context owning `ctx.subprocess`.
   * @param settings - Git settings from Config.
   */
  constructor(private readonly ctx: Context, private readonly settings: GitSettings) {}

  /**
   * Resolve the Git executable. On macOS the Xcode stub at `/usr/bin/git` opens an
   * installer dialog instead of running, so it counts as absent until developer tools
   * are selected.
   * @param signal - lifetime of the refresh.
   * @returns the executable path.
   * @throws RemoteError `skill-catalog/git-unavailable` when Git cannot be found.
   */
  async resolve(signal: AbortSignal): Promise<string> {
    let executable: string
    try {
      executable = await this.ctx.subprocess.resolveExecutable('git', undefined, signal)
    } catch (error: unknown) {
      signal.throwIfAborted()
      throw new RemoteError('skill-catalog/git-unavailable', 'Git is not installed', {}, { cause: error })
    }
    if (process.platform !== 'darwin' || executable !== '/usr/bin/git') return executable
    const probe = this.ctx.subprocess.spawn({
      argv: ['/usr/bin/xcode-select', '-p'], cwd: homedir(),
      stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } }, graceMs: 1_000, signal,
    })
    const outcome = await probe.done.catch(() => ({ exitCode: null }))
    signal.throwIfAborted()
    if (outcome.exitCode === 0) return executable
    throw new RemoteError('skill-catalog/git-unavailable', 'Git is not installed', {})
  }

  /**
   * Run one Git command and return its standard output.
   * @param git - resolved executable.
   * @param args - subcommand and arguments after the hardening flags.
   * @param cwd - working directory.
   * @param signal - lifetime of the refresh.
   * @returns standard output, bounded by `gitOutputMaxBytes`.
   */
  run(git: string, args: readonly string[], cwd: string, signal: AbortSignal): Promise<string> {
    return this.execute(git, args, cwd, signal, undefined)
  }

  /**
   * List the link (`120000`) and submodule (`160000`) entries of `HEAD`. The output of
   * `git ls-tree -r -z` grows with the repository, so it is streamed and only those
   * entries are kept.
   * @param git - resolved executable.
   * @param cwd - clone directory.
   * @param signal - lifetime of the refresh.
   * @returns the special entries.
   */
  async specials(git: string, cwd: string, signal: AbortSignal): Promise<TreeSpecials> {
    const links: string[] = []
    const submodules: string[] = []
    let pending = Buffer.alloc(0)
    await this.execute(git, ['ls-tree', '-r', '-z', 'HEAD'], cwd, signal, (chunk) => {
      pending = Buffer.concat([pending, chunk])
      for (let end = pending.indexOf(0); end >= 0; end = pending.indexOf(0)) {
        const record = pending.subarray(0, end).toString('utf8')
        pending = pending.subarray(end + 1)
        const tab = record.indexOf('\t')
        const mode = record.slice(0, record.indexOf(' '))
        if (mode === '120000') links.push(record.slice(tab + 1))
        else if (mode === '160000') submodules.push(record.slice(tab + 1))
      }
    })
    return { links, submodules }
  }

  private async execute(
    git: string, args: readonly string[], cwd: string, signal: AbortSignal, onChunk: ((chunk: Buffer) => void) | undefined,
  ): Promise<string> {
    const deadline = AbortSignal.timeout(this.settings.timeoutMs)
    const handle = this.ctx.subprocess.spawn({
      argv: [git, ...hardeningArgs(this.settings), ...args], cwd, env: { ...GIT_ENV },
      stdio: {
        stdin: 'ignore',
        stdout: onChunk === undefined ? { maxBytes: this.settings.outputMaxBytes } : 'pipe',
        stderr: { maxBytes: this.settings.outputMaxBytes },
      },
      graceMs: GRACE_MS, signal: AbortSignal.any([signal, deadline]),
    })
    // A reader failure leaves the process to the deadline, so both settle.
    const [read, done] = await Promise.allSettled([
      // oxlint-disable-next-line typescript/no-non-null-assertion -- stdout is piped whenever onChunk is set.
      onChunk === undefined ? Promise.resolve() : consume(handle.stdout!, onChunk), handle.done,
    ])
    signal.throwIfAborted()
    if (deadline.aborted) throw this.timeout()
    const failure = [done, read].find((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (failure !== undefined) {
      throw new RemoteError('skill-catalog/git-unavailable', `Git could not run: ${String(failure.reason)}`, {}, { cause: failure.reason })
    }
    const outcome = (done as PromiseFulfilledResult<SubprocessOutcome>).value
    if (outcome.exitCode !== 0) {
      // oxlint-disable-next-line typescript/no-non-null-assertion -- stderr is always collected.
      const output = handle.collected.stderr!.readFrom(0).text.trim()
      throw new RemoteError('skill-catalog/git-failed', `git ${args[0]} failed${output === '' ? '' : `: ${output}`}`, {
        exitCode: outcome.exitCode, output,
      })
    }
    // oxlint-disable-next-line typescript/no-non-null-assertion -- stdout is collected whenever onChunk is unset.
    return onChunk === undefined ? handle.collected.stdout!.readFrom(0).text : ''
  }

  private timeout(): RemoteError<'skill-catalog/git-timeout'> {
    // The service terminates the process tree when the deadline aborts its signal.
    return new RemoteError('skill-catalog/git-timeout', `Git did not finish within ${this.settings.timeoutMs} ms`, {
      timeoutMs: this.settings.timeoutMs,
    })
  }
}

async function consume(stream: AsyncIterable<unknown>, onChunk: (chunk: Buffer) => void): Promise<void> {
  for await (const chunk of stream) onChunk(chunk as Buffer)
}
