/** A git command runner over the subprocess capability, and git executable discovery. */
import { homedir } from 'node:os'
import type { SubprocessRuntime } from '@squidharness/squid-subprocess'
import type { GitCommandOptions, GitCommandResult, GitCommandRunner } from './status.ts'

/** Milliseconds a git child gets to exit after termination starts; a fixed lifecycle constant. */
const TERMINATE_GRACE_MS = 2_000
/** Retained stderr tail for diagnostics. */
const STDERR_TAIL_BYTES = 16 * 1024

/** Bounds every command of one runner runs under. */
export interface GitRunnerLimits {
  /** Milliseconds before a command is terminated. */
  readonly timeoutMs: number
  /** In-memory stdout cap in bytes; a longer output keeps its tail and reports `truncated`. */
  readonly outputMaxBytes: number
}

/** Runs one resolved git executable without a shell, under a timeout and an output cap. */
export class SubprocessGitRunner implements GitCommandRunner {
  /**
   * @param subprocess - the subprocess capability that spawns git.
   * @param executable - the resolved git executable.
   * @param limits - timeout and output cap.
   */
  constructor(
    private readonly subprocess: SubprocessRuntime,
    private readonly executable: string,
    private readonly limits: GitRunnerLimits,
  ) {}

  /**
   * Run `git <args>` to completion.
   * @param args - git arguments; never shell-interpreted.
   * @param options - working directory, environment, standard input, timeout, and cancellation.
   * @returns exit facts and collected output.
   * @throws Error when the command times out, is aborted, or cannot spawn.
   */
  async run(args: readonly string[], options: GitCommandOptions): Promise<GitCommandResult> {
    const timeoutMs = options.timeoutMs ?? this.limits.timeoutMs
    const timeout = AbortSignal.timeout(timeoutMs)
    const signal = AbortSignal.any([options.signal, timeout])
    const handle = this.subprocess.spawn({
      argv: [this.executable, ...args],
      cwd: options.cwd,
      stdio: {
        stdin: options.stdin === undefined ? 'ignore' : { data: options.stdin },
        stdout: { maxBytes: this.limits.outputMaxBytes },
        stderr: { maxBytes: STDERR_TAIL_BYTES },
      },
      graceMs: TERMINATE_GRACE_MS,
      signal,
      env: { ...options.env },
    })
    const outcome = await handle.done
    if (signal.aborted) {
      throw new Error(`git ${args.join(' ')} ${timeout.aborted ? `timed out after ${timeoutMs}ms` : 'was aborted'}`)
    }
    /* v8 ignore start -- collect-mode stdio always yields both readers. */
    const stdout = handle.collected.stdout?.readFrom(0) ?? { text: '', lossy: false }
    const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
    /* v8 ignore stop */
    return { exitCode: outcome.exitCode, stdout: stdout.text, stderr, truncated: stdout.lossy }
  }
}

/**
 * Find a usable git executable. On macOS `/usr/bin/git` is a stub that opens an
 * install prompt when the developer tools are absent, so it counts only when
 * `xcode-select -p` succeeds.
 * @param subprocess - the subprocess capability.
 * @param signal - cancellation.
 * @returns the executable, or `null` when git is unavailable.
 */
export async function resolveGitExecutable(subprocess: SubprocessRuntime, signal: AbortSignal): Promise<string | null> {
  let executable: string
  try {
    executable = await subprocess.resolveExecutable('git', undefined, signal)
  } catch {
    return null
  }
  if (process.platform !== 'darwin' || executable !== '/usr/bin/git') return executable
  const probe = subprocess.spawn({
    argv: ['/usr/bin/xcode-select', '-p'], cwd: homedir(),
    stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } }, graceMs: 1_000, signal,
  })
  const outcome = await probe.done.catch(() => ({ exitCode: null }))
  return outcome.exitCode === 0 ? executable : null
}
