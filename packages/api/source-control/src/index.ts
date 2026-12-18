/**
 * The `sourceControl` Remote namespace: a Session workspace's git repository,
 * read with the hardened settings of `@squidharness/squid-source-control` and
 * followed live for Source Control views (specs/workspace/0006).
 *
 * Reads never run a command the repository chose and never reach the network.
 * A follow re-reads only when something may have changed: a file write the
 * Host observed under the workspace, the end of an agent turn, a change among
 * the git directory's direct entries (`index`, `HEAD`, `FETCH_HEAD`, ...), or
 * an explicit `refresh`. `diff` serves the comparison a row opens, with its
 * repository sides read through `git cat-file blob` (no filter or textconv).
 */
import { isAbsolute, relative } from 'node:path'
import type { Context } from '@squidharness/cordis'
import z from '@squidharness/schemastery'
import type {} from '@squidharness/squid-agent'
import type { WorkspaceFileScope } from '@squidharness/squid-api-workspace-files'
import { FsError } from '@squidharness/squid-fs'
import type {} from '@squidharness/squid-session'
import {
  classifyText, groupRecords, readFileDiff, readStatusRecords, resolveGitExecutable, StatusOutputTooLargeError, SubprocessGitRunner,
  UnsafeRepositoryPathError, type DiffSideContent, type GitCommandRunner,
} from '@squidharness/squid-source-control'
import type {} from '@squidharness/squid-subprocess'
import { Remote, RemoteError, TypertRemoteService } from '@squidharness/squid-typert-protocol'
import { followRepository, type SnapshotRead } from './follow.ts'
import type { ScmDiffRequest, ScmDiffResult, ScmSnapshot } from './types.ts'

export type * from './types.ts'

declare module '@squidharness/cordis' {
  interface Context {
    /** Host owner of the `sourceControl` Remote namespace. */
    sourceControl: SourceControl
  }
}

/** Deployment bounds on every git read. */
export interface Config {
  /** Milliseconds one git command may run before it is terminated. */
  readonly timeoutMs: number
  /** In-memory cap, in bytes, on one command's output. */
  readonly outputMaxBytes: number
  /** Most changed paths one snapshot lists; the rest are reported as truncated. */
  readonly maxEntries: number
  /** Milliseconds nudges are coalesced before a follow reads again. */
  readonly refreshDebounceMs: number
  /** `all` lists each untracked file; `normal` lists an untracked directory once. */
  readonly untrackedFiles: 'all' | 'normal'
  /** Largest file side, in bytes, a comparison reads; a larger side shows the oversized notice. */
  readonly diffMaxFileBytes: number
  /** Milliseconds a line comparison may run before it degrades to whole-file replacement. */
  readonly diffTimeoutMs: number
}

/** The validated configuration schema. */
export const Config: z<Config> = z.object({
  timeoutMs: z.natural().min(1).default(15_000).description('Milliseconds one git command may run.'),
  outputMaxBytes: z.natural().min(1).default(8 * 1024 * 1024).description('Output cap, in bytes, of one git command.'),
  maxEntries: z.natural().min(1).default(5_000).description('Most changed paths one snapshot lists.'),
  refreshDebounceMs: z.natural().default(250).description('Milliseconds nudges are coalesced before a re-read.'),
  untrackedFiles: z.union(['all', 'normal'] as const).default('all').description('How untracked directories are listed.'),
  diffMaxFileBytes: z.natural().min(1).default(2 * 1024 * 1024).description('Largest file side, in bytes, a comparison reads.'),
  diffTimeoutMs: z.natural().min(1).default(100).description('Milliseconds a line comparison may run.'),
})

/**
 * Whether a path is inside a directory or is the directory itself.
 * @param root - absolute directory.
 * @param path - absolute path.
 * @returns true when `path` is `root` or below it.
 */
function inside(root: string, path: string): boolean {
  const rest = relative(root, path)
  return rest === '' || (!rest.startsWith('..') && !isAbsolute(rest))
}

/** Host Remote reads of a Session workspace's git repository. */
export class SourceControl extends TypertRemoteService {
  static inject = ['subprocess', 'fs']

  static Config: z<Config> = Config

  private readonly lifetime = new AbortController()
  private readonly listeners = new Set<{ readonly root: string; readonly nudge: () => void }>()
  private git: Promise<GitCommandRunner | null> | undefined

  /**
   * @param ctx - Host context with the subprocess and filesystem capabilities.
   * @param config - validated bounds.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'sourceControl')
    ctx.effect(() => () => { this.lifetime.abort(new Error('source-control is stopping')) }, 'source-control: lifetime')
    ctx.on('fs/observed', (target) => {
      const path = ctx.fs.processPath(target)
      for (const listener of this.listeners) if (inside(listener.root, path)) listener.nudge()
    })
    ctx.on('session/event', (_session, event) => {
      if (event.type === 'turn/end') for (const listener of this.listeners) listener.nudge()
    })
  }

  /**
   * Follow the git repository enclosing the Session's workspace.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - stream lifetime.
   * @returns the current snapshot, then each different one as the repository changes.
   */
  @Remote({ mode: 'stream' })
  follow(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): AsyncIterable<ScmSnapshot> {
    const root = workspaceFileScope.workspaceRoot
    return followRepository({
      read: lifetime => this.read(root, lifetime),
      watch: async (gitDir, changed, lifetime) => {
        const target = await this.ctx.fs.resolve(gitDir, { signal: lifetime })
        return this.ctx.fs.watch(target, () => { changed() }, lifetime)
      },
      subscribe: (nudge) => {
        const listener = { root, nudge }
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
      debounceMs: this.config.refreshDebounceMs,
      warn: (error) => { this.ctx.logger.debug(error) },
    }, AbortSignal.any([signal, this.lifetime.signal]))
  }

  /**
   * Read the repository now and wake every follow of the same workspace.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller lifetime.
   * @returns the current snapshot.
   */
  @Remote
  async refresh(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<ScmSnapshot> {
    const root = workspaceFileScope.workspaceRoot
    for (const listener of this.listeners) if (listener.root === root) listener.nudge()
    return (await this.read(root, AbortSignal.any([signal, this.lifetime.signal]))).snapshot
  }

  /**
   * Compare one changed path as its Source Control group defines the comparison.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param request - the row's repository-relative path, group side, and rename source.
   * @param signal - caller lifetime.
   * @returns the comparison, or why the workspace has no readable repository.
   * @throws RemoteError `gateway/bad-request` when a path is absolute, climbs out of the repository, or names the git directory.
   */
  @Remote
  async diff(workspaceFileScope: WorkspaceFileScope, request: ScmDiffRequest, signal: AbortSignal): Promise<ScmDiffResult> {
    const root = workspaceFileScope.workspaceRoot
    const git = await this.runner()
    if (git === null) return { kind: 'git-missing' }
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    const { diffMaxFileBytes: maxFileBytes, diffTimeoutMs } = this.config
    try {
      return await readFileDiff(git, root, request, (path, maxBytes, readSignal) => this.readWorking(root, path, maxBytes, readSignal), {
        maxFileBytes, diffTimeoutMs,
      }, lifetime)
    } catch (error) {
      if (error instanceof UnsafeRepositoryPathError) throw new RemoteError('gateway/bad-request', error.message, {})
      if (lifetime.aborted) throw error
      return { kind: 'failed', message: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Read the working-tree side of a comparison. A symbolic link is not
   * followed: Git stores the link's target text, and following it could read
   * a file outside the workspace, so it is reported as a side with no lines.
   * @param cwd - directory the relative path resolves against.
   * @param path - repository-relative path checked by the library.
   * @param maxBytes - largest file read as text.
   * @param signal - cancellation.
   * @returns the side's content.
   */
  private async readWorking(cwd: string, path: string, maxBytes: number, signal: AbortSignal): Promise<DiffSideContent> {
    const info = await this.ctx.fs.lstat(path, { cwd }, signal)
    if (info === undefined || info.type === 'directory') return { kind: 'missing' }
    if (info.type !== 'file') return { kind: 'binary' }
    if (info.size !== undefined && info.size > maxBytes) return { kind: 'oversized' }
    const target = await this.ctx.fs.resolve(path, { cwd, signal })
    try {
      return classifyText(new TextDecoder().decode(await this.ctx.fs.readBytes(target, signal, maxBytes)))
    } catch (error) {
      if (error instanceof FsError && error.code === 'FS_TOO_LARGE') return { kind: 'oversized' }
      if (error instanceof FsError && error.code === 'FS_NOT_FOUND') return { kind: 'missing' }
      throw error
    }
  }

  /**
   * Read one snapshot.
   * @param root - the workspace root.
   * @param signal - cancellation.
   * @returns the snapshot and the git directory to watch.
   */
  private async read(root: string, signal: AbortSignal): Promise<SnapshotRead> {
    const git = await this.runner()
    if (git === null) return { snapshot: { kind: 'git-missing' } }
    try {
      const { maxEntries: limit, untrackedFiles } = this.config
      const read = await readStatusRecords(git, root, { limit, untrackedFiles, renames: true }, signal)
      if (read.kind !== 'repository') return { snapshot: read }
      const { root: repositoryRoot, gitDir, head, stashCount, records, truncated } = read
      return { snapshot: { kind: 'repository', root: repositoryRoot, head, stashCount, groups: groupRecords(records), truncated }, gitDir }
    } catch (error) {
      if (signal.aborted) throw error
      const message = error instanceof StatusOutputTooLargeError
        ? `git status output exceeded ${this.config.outputMaxBytes} bytes`
        : error instanceof Error ? error.message : String(error)
      return { snapshot: { kind: 'failed', message } }
    }
  }

  /**
   * The git runner, resolved once.
   * @returns the runner, or `null` when git is unavailable.
   */
  private runner(): Promise<GitCommandRunner | null> {
    const { timeoutMs, outputMaxBytes } = this.config
    this.git ??= resolveGitExecutable(this.ctx.subprocess, this.lifetime.signal).then(executable => executable === null
      ? null
      : new SubprocessGitRunner(this.ctx.subprocess, executable, { timeoutMs, outputMaxBytes }))
    return this.git
  }
}

export default SourceControl
