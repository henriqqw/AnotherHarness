/** The hardened repository status read: locate the repository, neutralize its commands, run `git status`, and parse it. */
import { resolve } from 'node:path'
import { FILTER_DRIVER_QUERY, GIT_READ_ENV, readHardeningArgs, repositoryFilterDrivers } from './hardening.ts'
import { groupRecords, parseStatusV2, type ParsedStatus } from './porcelain-v2.ts'
import type { ScmInProgress, ScmRepositoryStatus, ScmUnavailable } from './types.ts'

/** Settled git command facts; a nonzero exit is a result, not an exception. */
export interface GitCommandResult {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  /** True when stdout exceeded the runner's cap and lost its head. */
  readonly truncated: boolean
}

/** Where and how one git command runs. */
export interface GitCommandOptions {
  readonly cwd: string
  /** Variables layered over the runner's own environment. */
  readonly env?: Readonly<Record<string, string>>
  /** Text written to the command's standard input, which is then closed; without it standard input is empty. */
  readonly stdin?: string
  /** Milliseconds this command may run, overriding the runner's default (network commands take longer). */
  readonly timeoutMs?: number
  readonly signal: AbortSignal
}

/** Runs one resolved git executable without a shell; the caller owns timeouts and output caps. */
export interface GitCommandRunner {
  /**
   * Run `git <args>` to completion.
   * @param args - git arguments.
   * @param options - working directory, environment layered over the runner's, and cancellation.
   * @returns the settled command facts.
   */
  run(args: readonly string[], options: GitCommandOptions): Promise<GitCommandResult>
}

/** Git's status output exceeded the runner's output cap, which keeps only its tail: the branch headers and the first records are lost. */
export class StatusOutputTooLargeError extends Error {
  override readonly name = 'StatusOutputTooLargeError'
}

/** What one status read includes. */
export interface StatusReadOptions {
  /** Most records to keep. */
  readonly limit: number
  /** `all` lists each untracked file; `normal` lists an untracked directory once. */
  readonly untrackedFiles: 'all' | 'normal'
  /** Whether staged renames are detected; without it a rename reads as a deletion and an addition. */
  readonly renames: boolean
}

/** One repository's parsed status with its root. */
export interface StatusRecords extends ParsedStatus {
  readonly kind: 'repository'
  /** Absolute repository root. */
  readonly root: string
  /** Absolute git directory: `.git` under the root, or elsewhere for a linked worktree. */
  readonly gitDir: string
}

/** A located repository with the filter drivers its read hardening blanks. */
export interface RepositoryContext {
  readonly kind: 'repository'
  /** Absolute repository root. */
  readonly root: string
  /** Absolute git directory, which a linked worktree keeps outside the root. */
  readonly gitDir: string
  /** Read flags for this repository: {@link readHardeningArgs} over its local and worktree filter drivers. */
  readonly hardening: readonly string[]
}

/**
 * Locate the repository containing a directory and prepare its read hardening.
 * @param git - command runner.
 * @param cwd - directory inside the repository.
 * @param signal - cancels the commands.
 * @returns the repository, or why there is none.
 * @throws UnsafeRepositoryConfigError when a filter driver name cannot be blanked.
 */
export async function readRepositoryContext(
  git: GitCommandRunner, cwd: string, signal: AbortSignal,
): Promise<RepositoryContext | ScmUnavailable> {
  const run = (args: readonly string[]) => git.run(args, { cwd, env: GIT_READ_ENV, signal })
  const top = await run(['rev-parse', '--show-toplevel', '--absolute-git-dir'])
  if (top.exitCode !== 0) {
    const message = top.stderr.trim()
    if (/not a git repository/i.test(message)) return { kind: 'not-a-repository' }
    if (/dubious ownership/i.test(message)) return { kind: 'dubious-ownership', message }
    throw new Error(`git rev-parse failed: ${message}`)
  }
  const [topLevel = '', gitDirectory = ''] = top.stdout.split('\n')
  const root = resolve(cwd, topLevel.trim())
  const gitDir = gitDirectory.trim() === '' ? resolve(root, '.git') : resolve(cwd, gitDirectory.trim())
  const config = await run(FILTER_DRIVER_QUERY)
  // `git config --get-regexp` exits 1 when no key matches.
  if (config.exitCode !== 0 && config.exitCode !== 1) throw new Error(`git config failed: ${config.stderr.trim()}`)
  const drivers = config.exitCode === 0 ? repositoryFilterDrivers(config.stdout) : []
  return { kind: 'repository', root, gitDir, hardening: readHardeningArgs(drivers) }
}

/**
 * Read the ungrouped status records of the repository enclosing a directory.
 * @param git - command runner.
 * @param cwd - absolute directory inside the repository.
 * @param options - entry limit, untracked mode and rename detection.
 * @param signal - cancellation.
 * @returns the records, or why the directory has none.
 * @throws StatusOutputTooLargeError when the status output was cut by the runner's cap.
 * @throws Error when git fails otherwise.
 * @throws UnsafeRepositoryConfigError when the repository's configuration cannot be neutralized.
 */
export async function readStatusRecords(
  git: GitCommandRunner, cwd: string, options: StatusReadOptions, signal: AbortSignal,
): Promise<StatusRecords | ScmUnavailable> {
  const repository = await readRepositoryContext(git, cwd, signal)
  if (repository.kind !== 'repository') return repository
  const { root, gitDir, hardening } = repository
  const status = await git.run([
    ...hardening,
    'status', '--porcelain=v2', '-z', '--branch', '--show-stash', `--untracked-files=${options.untrackedFiles}`,
    ...options.renames ? [] : ['--no-renames'],
  ], { cwd, env: GIT_READ_ENV, signal })
  if (status.exitCode !== 0) throw new Error(`git status failed: ${status.stderr.trim()}`)
  if (status.truncated) throw new StatusOutputTooLargeError('git status output exceeded the output cap')
  return { kind: 'repository', root, gitDir, ...parseStatusV2(status.stdout, options.limit) }
}

/**
 * Read the status of the repository enclosing a directory, grouped for a Source Control view.
 * @param git - command runner.
 * @param cwd - absolute directory inside the repository.
 * @param options - entry limit and untracked mode; renames are always detected.
 * @param signal - cancellation.
 * @returns the repository status, or why the directory has none.
 * @throws StatusOutputTooLargeError when the status output was cut by the runner's cap.
 * @throws Error when git fails otherwise.
 * @throws UnsafeRepositoryConfigError when the repository's configuration cannot be neutralized.
 */
export async function readRepositoryStatus(
  git: GitCommandRunner, cwd: string, options: Omit<StatusReadOptions, 'renames'>, signal: AbortSignal,
): Promise<ScmRepositoryStatus | ScmUnavailable> {
  const read = await readStatusRecords(git, cwd, { ...options, renames: true }, signal)
  if (read.kind !== 'repository') return read
  return {
    kind: 'repository',
    root: read.root,
    head: read.head,
    stashCount: read.stashCount,
    groups: groupRecords(read.records),
    truncated: read.truncated,
  }
}

/** The marker each in-progress operation leaves in the git directory, checked in this order (a rebase can stop on a cherry-pick). */
const IN_PROGRESS_MARKERS: readonly (readonly [string, ScmInProgress])[] = [
  ['rebase-merge', 'rebase'], ['rebase-apply', 'rebase'], ['MERGE_HEAD', 'merge'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert'],
]

/**
 * Which multi-step operation is in progress, from the files Git keeps in the
 * git directory while it runs; reading them runs no command.
 * @param gitDir - absolute git directory.
 * @param exists - whether an entry exists in the git directory.
 * @returns the operation, or undefined when none is in progress.
 */
export async function readInProgress(gitDir: string, exists: (path: string) => Promise<boolean>): Promise<ScmInProgress | undefined> {
  for (const [marker, operation] of IN_PROGRESS_MARKERS) {
    if (await exists(resolve(gitDir, marker))) return operation
  }
  return undefined
}
