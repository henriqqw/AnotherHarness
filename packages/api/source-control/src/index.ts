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
 *
 * Operations (stage, commit, checkout, pull, ...) run one at a time per
 * repository with the repository's configuration active, so its hooks run as
 * users expect; every one that can run such a command needs the workspace's
 * trust first. Network commands run only from these explicit calls.
 */
import { createHash } from 'node:crypto'
import { isAbsolute, relative } from 'node:path'
import type { Context } from '@squidharness/cordis'
import z from '@squidharness/schemastery'
import type {} from '@squidharness/squid-agent'
import type { WorkspaceFileScope } from '@squidharness/squid-api-workspace-files'
import { FsError, type FsTarget, type FsVersion } from '@squidharness/squid-fs'
import type {} from '@squidharness/squid-session'
import type { SessionId } from '@squidharness/squid-session/types'
import {
  ABORT_ARGS, AHEAD_BEHIND_ARGS, checkoutArgs, commitFilesArgs, historyArgs, isCommitHash, parseAheadBehind, parseCommitFiles, parseHistory,
  classifyText, commitCommand, CONTINUE_ARGS, CONTINUE_ENV, discardPlan, GIT_READ_ENV, groupRecords, parseRefs, pushArgs, readFileDiff,
  readInProgress, readRepositoryContext, readStatusRecords, REFS_QUERY, RepositoryQueue, resolveGitExecutable, ConflictChangedError,
  InvalidSelectionError, MESSAGE_INSTRUCTION, messageInput, messagePrompt, STAGED_DIFF_ARGS, STAGED_SUMMARY_ARGS, isRepositoryPath,
  markResolvedPlan, parseConflicts, resolveConflict, runOperation, sameConflict, ScmOperationError, selectionCommand, stageArgs, stashArgs,
  StatusOutputTooLargeError, SubprocessGitRunner, TrustStore, unstageArgs, UnsafeRepositoryPathError, type DiffSideContent,
  type GitCommandRunner, type RepositoryContext, type TrustFileIo,
} from '@squidharness/squid-source-control'
import type {} from '@squidharness/squid-subprocess'
import { Remote, RemoteError, TypertRemoteService } from '@squidharness/squid-typert-protocol'
import type { WorkspaceRegistry } from '@squidharness/squid-workspace'
import { followRepository, type SnapshotRead } from './follow.ts'
import type {
  ScmCheckoutInput, ScmCommitFile, ScmCommitInput, ScmDiffRequest, ScmHistory, ScmDiffResult, ScmDiscardTarget, ScmPathTarget,
  ScmConflictRead, ScmConflictResolution, ScmMessageChunk, ScmMessageInput, ScmMessageModel, ScmPushInput, ScmRefList, ScmResolveTarget,
  ScmSelectionRequest, ScmSnapshot,
} from './types.ts'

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
  /** Milliseconds a fetch, pull or push may run. */
  readonly networkTimeoutMs: number
  /** Commits one Graph page lists. */
  readonly historyPageSize: number
  /** Most bytes of staged diff a generated commit message is drafted from. */
  readonly messageDiffMaxBytes: number
  /** Absolute path of the file that keeps each workspace's trust decision; without it decisions last until the Host stops. */
  readonly trustFile?: string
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
  networkTimeoutMs: z.natural().min(1).default(120_000).description('Milliseconds a fetch, pull or push may run.'),
  historyPageSize: z.natural().min(10).max(500).default(50).description('Commits one Source Control Graph page lists.'),
  messageDiffMaxBytes: z.natural().min(4096).default(65536)
    .description('Most bytes of staged diff a generated commit message is drafted from; the rest is left out and the request says so.'),
  trustFile: z.string().min(1).description('Absolute path of the file that keeps each workspace\'s repository trust decision.'),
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

/** A located repository an operation runs in, with the workspace key its trust is kept under. */
interface OperationTarget {
  readonly git: GitCommandRunner
  readonly repository: RepositoryContext
  /** The workspace root the Session uses, whose follows are woken after the operation. */
  readonly workspaceRoot: string
  readonly trustKey: string
  readonly signal: AbortSignal
}

/** How one command of an operation runs. */
interface OperationRunOptions {
  /** Standard input, such as a commit message. */
  readonly stdin?: string
  /** The command reaches a remote, so it gets the network timeout. */
  readonly network?: boolean
  /** Variables layered over the operation environment. */
  readonly env?: Readonly<Record<string, string>>
}

/** Runs one git command of an operation in the repository; a failure becomes an `ScmOperationError`. */
type OperationRun = (args: readonly string[], options?: OperationRunOptions) => Promise<unknown>

/** Host Remote reads and operations of a Session workspace's git repository. */
export class SourceControl extends TypertRemoteService {
  static inject = ['subprocess', 'fs']

  static Config: z<Config> = Config

  private readonly lifetime = new AbortController()
  private readonly listeners = new Set<{ readonly root: string; readonly nudge: () => void }>()
  private readonly queue = new RepositoryQueue()
  private readonly trustStore: TrustStore
  private registry: WorkspaceRegistry | undefined
  private git: Promise<GitCommandRunner | null> | undefined

  /**
   * @param ctx - Host context with the subprocess and filesystem capabilities.
   * @param config - validated bounds.
   * @throws Error when `trustFile` is not an absolute path.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'sourceControl')
    if (config.trustFile !== undefined && !isAbsolute(config.trustFile)) {
      throw new Error(`source-control: trustFile must be an absolute path, got ${JSON.stringify(config.trustFile)}`)
    }
    this.trustStore = new TrustStore(config.trustFile === undefined ? undefined : this.trustFileIo(config.trustFile))
    // Trust is kept per workspace record when the registry runs; without it, per repository.
    ctx.inject(['workspaceRegistry'], (scope) => {
      this.registry = scope.workspaceRegistry
      scope.effect(() => () => { this.registry = undefined }, 'source-control: workspace registry')
    })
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
   * Trust the workspace's repository to run its own commands during operations.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller lifetime.
   * @throws RemoteError `scm/git-missing` or `scm/not-a-repository` when there is no repository.
   */
  @Remote
  async trust(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<void> {
    const target = await this.locate(workspaceFileScope.workspaceRoot, signal)
    await this.trustStore.trust(target.trustKey)
    this.wake(target.workspaceRoot)
  }

  /**
   * Withdraw the workspace's trust; operations are refused again until it is given back.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller lifetime.
   * @throws RemoteError `scm/git-missing` or `scm/not-a-repository` when there is no repository.
   */
  @Remote
  async revokeTrust(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<void> {
    const target = await this.locate(workspaceFileScope.workspaceRoot, signal)
    await this.trustStore.revoke(target.trustKey)
    this.wake(target.workspaceRoot)
  }

  /**
   * Create a repository in the workspace with `git init`; it runs no repository command, so it needs no trust.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller lifetime.
   * @throws RemoteError `scm/git-missing` when git is unavailable, or `scm/failed` when Git refuses.
   */
  @Remote
  async init(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<void> {
    const root = workspaceFileScope.workspaceRoot
    const git = await this.runner()
    if (git === null) throw new RemoteError('scm/git-missing', 'Git was not found.', {})
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    await this.guard(() => this.queue.run(root, () => runOperation(git, root, ['init'], { signal: lifetime })))
    this.wake(root)
  }

  /**
   * Stage paths with one `git add`; staging a conflicted path marks it resolved.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param paths - repository-relative paths, with rename sources.
   * @param signal - caller lifetime.
   * @throws RemoteError `gateway/bad-request` for an unsafe path, `scm/untrusted` before trust, or the `scm/*` code of Git's failure.
   */
  @Remote
  async stage(workspaceFileScope: WorkspaceFileScope, paths: readonly ScmPathTarget[], signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, true, (_target, run) => run(stageArgs(paths)))
  }

  /**
   * Unstage paths with one `git restore --staged` (`git rm --cached` before the first commit).
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param paths - repository-relative paths, with rename sources.
   * @param signal - caller lifetime.
   * @throws RemoteError `gateway/bad-request` for an unsafe path, or the `scm/*` code of Git's failure.
   */
  @Remote
  async unstage(workspaceFileScope: WorkspaceFileScope, paths: readonly ScmPathTarget[], signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, false, async (target, run) => {
      const unborn = (await target.git.run(['rev-parse', '--verify', '--quiet', 'HEAD'], {
        cwd: target.repository.root, env: GIT_READ_ENV, signal: target.signal,
      })).exitCode !== 0
      await run(unstageArgs(paths, unborn))
    })
  }

  /**
   * Discard working-tree changes: tracked paths return to the index with one `git restore`,
   * and untracked paths are deleted with one `git clean`.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param paths - repository-relative paths, each with whether it is untracked.
   * @param signal - caller lifetime.
   * @throws RemoteError `gateway/bad-request` for an unsafe path, `scm/untrusted` before trust, or the `scm/*` code of Git's failure.
   */
  @Remote
  async discard(workspaceFileScope: WorkspaceFileScope, paths: readonly ScmDiscardTarget[], signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, true, async (_target, run) => {
      for (const args of discardPlan(paths)) await run(args)
    })
  }

  /**
   * Stage, unstage or discard one block or picked lines of a comparison with
   * `git apply` (specs/workspace/0007). The patch is built from a fresh read of
   * both sides, after checking that the picked hunks are still the ones shown.
   * Unstage changes only the index and needs no trust; stage and discard need
   * it, as their whole-file forms do.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param request - the path, the action and the picked changes with the hunks they came from.
   * @param signal - caller lifetime.
   * @throws RemoteError `gateway/bad-request` for an unsafe path or a selection naming no change, `scm/untrusted` before trust,
   * `scm/patch-failed` when the comparison changed or Git refused the patch, or the `scm/*` code of Git's failure.
   */
  @Remote
  async applySelection(workspaceFileScope: WorkspaceFileScope, request: ScmSelectionRequest, signal: AbortSignal): Promise<void> {
    const { diffMaxFileBytes: maxFileBytes, diffTimeoutMs } = this.config
    await this.operate(workspaceFileScope, signal, request.action !== 'unstage', async (target, run) => {
      const { root } = target.repository
      const command = await selectionCommand(target.git, target.repository, request,
        (path, maxBytes, readSignal) => this.readWorking(root, path, maxBytes, readSignal), { maxFileBytes, diffTimeoutMs }, target.signal)
      if (command !== undefined) await run(command.args, { stdin: command.stdin })
    })
  }

  /**
   * List a working file's conflict regions for the Merge Changes comparison. It
   * only reads the file, so it needs no trust.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - the repository-relative path.
   * @param signal - caller lifetime.
   * @returns the regions, or why the file has none to list.
   * @throws RemoteError `gateway/bad-request` for an unsafe path, or `scm/git-missing` / `scm/not-a-repository`.
   */
  @Remote
  async conflicts(workspaceFileScope: WorkspaceFileScope, path: string, signal: AbortSignal): Promise<ScmConflictRead> {
    if (!isRepositoryPath(path)) throw new RemoteError('gateway/bad-request', 'the path must stay inside the repository', {})
    const target = await this.locate(workspaceFileScope.workspaceRoot, signal)
    const side = await this.readWorking(target.repository.root, path, this.config.diffMaxFileBytes, target.signal)
    if (side.kind !== 'text') return { kind: side.kind }
    return { kind: 'conflicts', regions: parseConflicts(side.text) }
  }

  /**
   * Accept Current, Accept Incoming or Accept Both for one conflict region,
   * rewriting the working file in place (specs/workspace/0007 AC-6). The file
   * must still hold the region the tab showed, and the write is refused if the
   * file changes between reading and writing.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param resolution - the path, the region's index, the choice and the region as shown.
   * @param signal - caller lifetime.
   * @throws RemoteError `gateway/bad-request` for an unsafe path, `scm/untrusted` before trust, or `scm/patch-failed` when the
   * file changed.
   */
  @Remote
  async resolveConflict(workspaceFileScope: WorkspaceFileScope, resolution: ScmConflictResolution, signal: AbortSignal): Promise<void> {
    const { path, index, choice, shown } = resolution
    if (!isRepositoryPath(path)) throw new RemoteError('gateway/bad-request', 'the path must stay inside the repository', {})
    await this.operate(workspaceFileScope, signal, true, async (target) => {
      const file = await this.readGuarded(target.repository.root, path, target.signal)
      const region = parseConflicts(file.text)[index]
      if (region === undefined || !sameConflict(region, shown)) {
        throw new ScmOperationError('scm/patch-failed', 'The file changed since its conflicts were read.')
      }
      await this.writeGuarded(file, resolveConflict(file.text, index, choice), target.signal)
    })
  }

  /**
   * Mark conflict paths resolved: kept paths are staged with `git add` once no
   * markers remain, and removed paths (a file one side deleted) with `git rm`.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param targets - the paths, each kept or removed.
   * @param signal - caller lifetime.
   * @throws RemoteError `gateway/bad-request` for an unsafe path, `scm/untrusted` before trust, `scm/markers-remain` when a kept
   * file still holds a conflict region, or the `scm/*` code of Git's failure.
   */
  @Remote
  async markResolved(workspaceFileScope: WorkspaceFileScope, targets: readonly ScmResolveTarget[], signal: AbortSignal): Promise<void> {
    const plan = markResolvedPlan(targets)
    await this.operate(workspaceFileScope, signal, true, async (target, run) => {
      for (const { path } of targets.filter(entry => entry.remove !== true)) {
        const side = await this.readWorking(target.repository.root, path, this.config.diffMaxFileBytes, target.signal)
        if (side.kind === 'text' && parseConflicts(side.text).length > 0) {
          throw new ScmOperationError('scm/markers-remain', `${path} still has conflict markers.`)
        }
      }
      for (const args of plan) await run(args)
    })
  }

  /**
   * The staged changes a generated commit message is drafted from: one summary
   * line per staged path and the staged diff, cut to `messageDiffMaxBytes`
   * (specs/workspace/0007 AC-8). A local read under the read hardening, so it
   * needs no trust and runs no external diff program or textconv.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller lifetime.
   * @returns the summary, the diff and whether it was cut.
   * @throws RemoteError `scm/git-missing` or `scm/not-a-repository`, or `scm/failed` when Git fails.
   */
  @Remote
  async messageInput(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<ScmMessageInput> {
    return this.readMessageInput(await this.locate(workspaceFileScope.workspaceRoot, signal))
  }

  /**
   * The model a generated commit message would come from: the one the
   * Session's last model request used.
   * @param workspaceFileScope - header-derived workspace root and Session identity.
   * @returns the provider and model, or unavailable when the Host has no model runtime or the Session no model.
   */
  @Remote
  messageModel(workspaceFileScope: WorkspaceFileScope): ScmMessageModel {
    const route = this.messageRoute(workspaceFileScope.sessionId)
    return route === undefined ? { kind: 'unavailable' } : { kind: 'ready', ...route }
  }

  /**
   * Draft a commit message from the staged changes with the Session's model
   * (specs/workspace/0007 AC-7, AC-8), streamed as it arrives. The request
   * carries a fixed instruction, the per-file summary and the staged diff cut
   * to `messageDiffMaxBytes`. It runs only when the user presses Generate, is
   * not part of the conversation, so it is neither written to the Session log
   * nor counted as usage, as title generation is not, and commits nothing.
   * Aborting the signal stops the model call.
   * @param workspaceFileScope - header-derived workspace root and Session identity.
   * @param signal - caller lifetime; Stop aborts it.
   * @returns the stream: `start`, then `text` pieces, then `done`; or one `failed`.
   */
  @Remote({ mode: 'stream' })
  async *generateMessage(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): AsyncIterable<ScmMessageChunk> {
    const llm = this.ctx.get('llm')
    const route = this.messageRoute(workspaceFileScope.sessionId)
    if (llm === undefined || route === undefined) {
      yield { kind: 'failed', message: 'This Session has no model to draft a message with.' }
      return
    }
    const target = await this.locate(workspaceFileScope.workspaceRoot, signal)
    const input = await this.readMessageInput(target)
    if (input.files === 0) {
      yield { kind: 'failed', message: 'Nothing is staged.' }
      return
    }
    yield { kind: 'start', ...route, truncated: input.truncated }
    const stream = llm.stream({
      ...route, system: MESSAGE_INSTRUCTION, signal: target.signal,
      messages: [{ role: 'user', content: [{ type: 'text', text: messagePrompt(input, this.config.messageDiffMaxBytes) }] }],
    })
    for await (const chunk of stream) {
      if (chunk.type === 'text-delta') yield { kind: 'text', text: chunk.text }
      if (chunk.type !== 'finish') continue
      if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted') {
        yield { kind: 'failed', message: chunk.reason.failure.message }
        return
      }
    }
    yield { kind: 'done' }
  }

  /**
   * The route of a generated message: the provider and model the Session's
   * last model request used, as its log records them. A Session that has not
   * yet sent a request has none, so nothing is guessed from defaults.
   * @param sessionId - the Session.
   * @returns the provider and model, or undefined when the Host has no model runtime or the Session no request yet.
   */
  private messageRoute(sessionId: SessionId): { provider: string; model: string } | undefined {
    if (this.ctx.get('llm') === undefined) return undefined
    const config = this.ctx.get('sessions')?.get(sessionId)?.requestHeader()?.config
    if (config === undefined || config.provider === '' || config.model === '') return undefined
    return { provider: config.provider, model: config.model }
  }

  /**
   * Read the staged changes for a generated message.
   * @param target - the located repository.
   * @returns the summary, the cut diff and whether it was cut.
   * @throws RemoteError `scm/failed` when Git fails.
   */
  private async readMessageInput(target: OperationTarget): Promise<ScmMessageInput> {
    const read = this.reader(target)
    const summary = await read(STAGED_SUMMARY_ARGS)
    const diff = await read(STAGED_DIFF_ARGS)
    for (const result of [summary, diff]) {
      if (result.exitCode !== 0) throw new RemoteError('scm/failed', result.stderr.trim() || 'git diff failed', {})
    }
    return messageInput(summary.stdout, diff.stdout, this.config.messageDiffMaxBytes, diff.truncated)
  }

  /**
   * Commit the staged changes, with the message on standard input.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param input - message and amend flag.
   * @param signal - caller lifetime.
   * @throws RemoteError `scm/untrusted` before trust, `scm/nothing-to-commit`, or the `scm/*` code of Git's failure.
   */
  @Remote
  async commit(workspaceFileScope: WorkspaceFileScope, input: ScmCommitInput, signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, true, async (target, run) => {
      // An empty message concludes a merge with Git's prepared message, as VS Code does.
      const merging = input.message.trim() === '' && input.amend !== true && await this.exists(`${target.repository.gitDir}/MERGE_HEAD`, target.signal)
      if (merging) await run(['commit', '--no-edit'])
      else {
        const { args, stdin } = commitCommand(input)
        await run(args, stdin === undefined ? {} : { stdin })
      }
    })
  }

  /**
   * Undo the last commit and keep its changes staged (`git reset --soft HEAD~1`); the first commit is undone by removing the branch ref.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller lifetime.
   * @throws RemoteError `scm/untrusted` before trust, or the `scm/*` code of Git's failure.
   */
  @Remote
  async undoLastCommit(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, true, async (target, run) => {
      const parent = await target.git.run(['rev-parse', '--verify', '--quiet', 'HEAD~1'], {
        cwd: target.repository.root, env: GIT_READ_ENV, signal: target.signal,
      })
      await run(parent.exitCode === 0 ? ['reset', '--soft', 'HEAD~1'] : ['update-ref', '-d', 'HEAD'])
    })
  }

  /**
   * List branches, remote branches and tags for the branch picker; it runs no repository command.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller lifetime.
   * @returns the refs and the remote names.
   * @throws RemoteError `scm/git-missing` or `scm/not-a-repository` when there is no repository.
   */
  @Remote
  async refs(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<ScmRefList> {
    const target = await this.locate(workspaceFileScope.workspaceRoot, signal)
    const run = (args: readonly string[]) => target.git.run([...target.repository.hardening, ...args], {
      cwd: target.repository.root, env: GIT_READ_ENV, signal: target.signal,
    })
    const [refs, remotes] = await Promise.all([run(REFS_QUERY), run(['remote'])])
    if (refs.exitCode !== 0) throw new RemoteError('scm/failed', refs.stderr.trim(), {})
    return { refs: parseRefs(refs.stdout), remotes: remotes.stdout.split('\n').map(line => line.trim()).filter(line => line !== '') }
  }

  /**
   * One page of the Graph: the branch's history together with its upstream's,
   * and which commits are incoming or outgoing. A local read under the read
   * hardening; it needs no trust and never reaches a remote (0007 AC-1).
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param skip - commits already listed, for the next page.
   * @param signal - caller lifetime.
   * @returns the page; empty on an unborn branch.
   * @throws RemoteError `scm/git-missing`, `scm/not-a-repository`, or `scm/failed` when Git cannot read the history.
   */
  @Remote
  async history(workspaceFileScope: WorkspaceFileScope, skip: number, signal: AbortSignal): Promise<ScmHistory> {
    const target = await this.locate(workspaceFileScope.workspaceRoot, signal)
    const run = this.reader(target)
    if ((await run(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).exitCode !== 0) {
      return { commits: [], incoming: [], outgoing: [], more: false }
    }
    const upstream = (await run(['rev-parse', '--verify', '--quiet', '@{upstream}'])).exitCode === 0
    const limit = this.config.historyPageSize
    const from = Number.isSafeInteger(skip) && skip > 0 ? skip : 0
    // One commit past the page tells whether another page exists.
    const [log, sides] = await Promise.all([
      run(historyArgs({ limit: limit + 1, skip: from }, upstream)),
      upstream ? run(AHEAD_BEHIND_ARGS) : undefined,
    ])
    if (log.exitCode !== 0) throw new RemoteError('scm/failed', log.stderr.trim(), {})
    const commits = parseHistory(log.stdout)
    const { incoming, outgoing } = sides === undefined || sides.exitCode !== 0
      ? { incoming: [], outgoing: [] }
      : parseAheadBehind(sides.stdout, this.config.maxEntries)
    return { commits: commits.slice(0, limit), incoming, outgoing, more: commits.length > limit }
  }

  /**
   * The paths one commit changed against its first parent (0007 AC-2).
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param hash - the commit's full object name.
   * @param signal - caller lifetime.
   * @returns the changed paths, at most `maxEntries`.
   * @throws RemoteError `gateway/bad-request` when `hash` is not a full object name; `scm/failed` when Git cannot read the commit.
   */
  @Remote
  async commitChanges(workspaceFileScope: WorkspaceFileScope, hash: string, signal: AbortSignal): Promise<ScmCommitFile[]> {
    if (!isCommitHash(hash)) throw new RemoteError('gateway/bad-request', 'a commit is named by its full object name', {})
    const target = await this.locate(workspaceFileScope.workspaceRoot, signal)
    const run = this.reader(target)
    const parent = await run(['rev-parse', '--verify', '--quiet', `${hash}^1`])
    const parentHash = parent.exitCode === 0 ? parent.stdout.trim() : undefined
    const files = await run(commitFilesArgs(hash, parentHash !== undefined && isCommitHash(parentHash) ? parentHash : undefined))
    if (files.exitCode !== 0) throw new RemoteError('scm/failed', files.stderr.trim(), {})
    return parseCommitFiles(files.stdout).slice(0, this.config.maxEntries)
  }

  /**
   * Switch branches, create one, or detach. With `stash`, local changes are stashed first, as VS Code's Stash & Switch does.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param input - what to check out.
   * @param stash - stash local changes (including untracked files) before switching.
   * @param signal - caller lifetime.
   * @throws RemoteError `scm/untrusted` before trust, `scm/checkout-would-overwrite`, or the `scm/*` code of Git's failure.
   */
  @Remote
  async checkout(workspaceFileScope: WorkspaceFileScope, input: ScmCheckoutInput, stash: boolean, signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, true, async (_target, run) => {
      const args = checkoutArgs(input)
      if (stash) await run(stashArgs(true))
      await run(args)
    })
  }

  /**
   * Fetch from the default remote. Runs only when the user asks.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller lifetime.
   * @throws RemoteError `scm/auth-failed`, `scm/timeout`, or the `scm/*` code of Git's failure.
   */
  @Remote
  async fetch(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, true, (_target, run) => run(['fetch'], { network: true }))
  }

  /**
   * Pull the upstream into the current branch, as the user's pull settings say (merge or rebase).
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller lifetime.
   * @throws RemoteError `scm/untrusted` before trust, `scm/conflict`, `scm/auth-failed`, or the `scm/*` code of Git's failure.
   */
  @Remote
  async pull(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, true, (_target, run) => run(['pull'], { network: true }))
  }

  /**
   * Push to the upstream, or publish the branch with `-u`. Force is never offered.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param input - the remote and branch to publish, when the branch has no upstream.
   * @param signal - caller lifetime.
   * @throws RemoteError `scm/push-rejected` when the remote has new commits, `scm/auth-failed`, or the `scm/*` code of Git's failure.
   */
  @Remote
  async push(workspaceFileScope: WorkspaceFileScope, input: ScmPushInput, signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, true, (_target, run) => run(pushArgs(input.publish), { network: true }))
  }

  /**
   * Pull, then push, stopping after a failed pull as VS Code's Sync Changes does.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller lifetime.
   * @throws RemoteError the `scm/*` code of the step that failed.
   */
  @Remote
  async sync(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, true, async (_target, run) => {
      await run(['pull'], { network: true })
      await run(['push'], { network: true })
    })
  }

  /**
   * Stash the working tree and index.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param includeUntracked - stash untracked files too.
   * @param signal - caller lifetime.
   * @throws RemoteError `scm/untrusted` before trust, or the `scm/*` code of Git's failure.
   */
  @Remote
  async stash(workspaceFileScope: WorkspaceFileScope, includeUntracked: boolean, signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, true, (_target, run) => run(stashArgs(includeUntracked)))
  }

  /**
   * Apply and drop the latest stash.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller lifetime.
   * @throws RemoteError `scm/untrusted` before trust, `scm/conflict`, or the `scm/*` code of Git's failure.
   */
  @Remote
  async stashPop(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, true, (_target, run) => run(['stash', 'pop']))
  }

  /**
   * Abort the merge, rebase, cherry-pick or revert in progress.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller lifetime.
   * @throws RemoteError `scm/untrusted` before trust, `scm/failed` when nothing is in progress, or Git's failure.
   */
  @Remote
  async abortOperation(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, true, async (target, run) => {
      const operation = await readInProgress(target.repository.gitDir, path => this.exists(path, target.signal))
      if (operation === undefined) throw new ScmOperationError('scm/failed', 'No merge, rebase, cherry-pick or revert is in progress.')
      await run(ABORT_ARGS[operation])
    })
  }

  /**
   * Continue the rebase, cherry-pick or revert in progress once no conflict is left; Git's prepared message is kept.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller lifetime.
   * @throws RemoteError `scm/untrusted` before trust, `scm/conflict`, or the `scm/*` code of Git's failure.
   */
  @Remote
  async continueOperation(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<void> {
    await this.operate(workspaceFileScope, signal, true, async (target, run) => {
      const operation = await readInProgress(target.repository.gitDir, path => this.exists(path, target.signal))
      const args = operation === undefined ? undefined : CONTINUE_ARGS[operation]
      if (args === undefined) throw new ScmOperationError('scm/failed', 'Nothing to continue; a merge concludes with a commit.')
      await run(args, { env: CONTINUE_ENV })
    })
  }

  /**
   * Locate the repository, check trust, run the work in the repository's queue, and wake its follows.
   * @param workspaceFileScope - the Session's workspace.
   * @param signal - caller lifetime.
   * @param needsTrust - whether the work can run repository commands.
   * @param work - the commands to run; `run` turns a failure into an `ScmOperationError`.
   */
  private async operate(
    workspaceFileScope: WorkspaceFileScope,
    signal: AbortSignal,
    needsTrust: boolean,
    work: (target: OperationTarget, run: OperationRun) => Promise<unknown>,
  ): Promise<void> {
    const target = await this.locate(workspaceFileScope.workspaceRoot, signal)
    if (needsTrust && !await this.trustStore.isTrusted(target.trustKey)) {
      throw new RemoteError('scm/untrusted', 'Trust this repository before running operations that can run its commands.', {})
    }
    const { git, repository } = target
    const run: OperationRun = (args, options = {}) =>
      runOperation(git, repository.root, args, {
        signal: target.signal,
        ...options.stdin === undefined ? {} : { stdin: options.stdin },
        ...options.network === true ? { timeoutMs: this.config.networkTimeoutMs } : {},
        ...options.env === undefined ? {} : { env: options.env },
      })
    try {
      await this.guard(() => this.queue.run(repository.root, () => work(target, run)))
    } finally {
      this.wake(target.workspaceRoot)
    }
  }

  /**
   * Turn library failures into Remote errors.
   * @param work - the operation.
   * @returns the operation's result.
   */
  private async guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (error) {
      if (error instanceof ScmOperationError) throw new RemoteError(error.code, error.message, {})
      if (error instanceof ConflictChangedError) throw new RemoteError('scm/patch-failed', error.message, {})
      if (error instanceof UnsafeRepositoryPathError || error instanceof InvalidSelectionError) {
        throw new RemoteError('gateway/bad-request', error.message, {})
      }
      throw error
    }
  }

  /**
   * A runner of read commands in a located repository, under the read hardening.
   * @param target - the located repository.
   * @returns a function running one git command.
   */
  private reader(target: OperationTarget): (args: readonly string[]) => ReturnType<GitCommandRunner['run']> {
    return args => target.git.run([...target.repository.hardening, ...args], {
      cwd: target.repository.root, env: GIT_READ_ENV, signal: target.signal,
    })
  }

  /**
   * Find the repository enclosing a workspace for an operation.
   * @param workspaceRoot - the Session's workspace root.
   * @param signal - caller lifetime.
   * @returns the runner, repository and trust key.
   * @throws RemoteError `scm/git-missing`, `scm/not-a-repository`, or `scm/failed` when Git refuses the repository.
   */
  private async locate(workspaceRoot: string, signal: AbortSignal): Promise<OperationTarget> {
    const git = await this.runner()
    if (git === null) throw new RemoteError('scm/git-missing', 'Git was not found.', {})
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    const repository = await readRepositoryContext(git, workspaceRoot, lifetime)
    if (repository.kind === 'not-a-repository') throw new RemoteError('scm/not-a-repository', 'This folder is not a Git repository.', {})
    if (repository.kind === 'dubious-ownership') throw new RemoteError('scm/failed', repository.message, {})
    return { git, repository, workspaceRoot, trustKey: await this.trustKey(workspaceRoot, repository.root), signal: lifetime }
  }

  /**
   * The key a workspace's trust is kept under: its registry id, never its path. A
   * workspace the registry does not know is keyed by a digest of its repository root.
   * @param workspaceRoot - the Session's workspace root.
   * @param repositoryRoot - the enclosing repository's root.
   * @returns the opaque key.
   */
  private async trustKey(workspaceRoot: string, repositoryRoot: string): Promise<string> {
    const workspace = await this.registry?.resolveByPath(workspaceRoot).catch(() => undefined)
    if (workspace !== undefined) return `workspace:${workspace.id}`
    return `repository:${createHash('sha256').update(repositoryRoot).digest('hex')}`
  }

  /**
   * Wake every follow of a workspace so it reads the new state.
   * @param workspaceRoot - the workspace root.
   */
  private wake(workspaceRoot: string): void {
    for (const listener of this.listeners) if (listener.root === workspaceRoot) listener.nudge()
  }

  /**
   * Whether a path exists, without following a final symbolic link.
   * @param path - absolute path.
   * @param signal - cancellation.
   * @returns true when something exists there.
   */
  private async exists(path: string, signal: AbortSignal): Promise<boolean> {
    try {
      return await this.ctx.fs.lstat(path, {}, signal) !== undefined
    } catch {
      return false
    }
  }

  /**
   * The trust file's reader and writer, through the Host filesystem.
   * @param file - absolute path of the trust file.
   * @returns the storage the trust store uses.
   */
  private trustFileIo(file: string): TrustFileIo {
    return {
      read: async () => {
        try {
          return await this.ctx.fs.readText(await this.ctx.fs.resolve(file, {}))
        } catch (error) {
          if (error instanceof FsError && error.code === 'FS_NOT_FOUND') return undefined
          throw error
        }
      },
      write: async (text) => { await this.ctx.fs.writeText(await this.ctx.fs.resolve(file, {}), text) },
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
   * Read a working file for a rewrite, with the version that guards the write.
   * @param cwd - the repository root.
   * @param path - repository-relative path, already checked.
   * @param signal - cancellation.
   * @returns the resolved target, its text and its version.
   * @throws ScmOperationError `scm/patch-failed` when the path is not a regular UTF-8 text file within the size bound.
   */
  private async readGuarded(
    cwd: string, path: string, signal: AbortSignal,
  ): Promise<{ target: FsTarget; text: string; version?: FsVersion }> {
    const info = await this.ctx.fs.lstat(path, { cwd }, signal)
    if (info?.type !== 'file') throw new ScmOperationError('scm/patch-failed', `${path} is not a regular file.`)
    const target = await this.ctx.fs.resolve(path, { cwd, signal })
    // The version is taken first, so a change between this read and the write is refused by the guard.
    const version = (await this.ctx.fs.stat(target, signal))?.version
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(await this.ctx.fs.readBytes(target, signal, this.config.diffMaxFileBytes))
    } catch (error) {
      if (error instanceof FsError || error instanceof TypeError) throw new ScmOperationError('scm/patch-failed', `${path} cannot be read as text.`)
      throw error
    }
    return { target, text, ...version === undefined ? {} : { version } }
  }

  /**
   * Write a file read by {@link SourceControl.readGuarded}, refusing when it changed since.
   * @param file - the read file.
   * @param text - the new text.
   * @param signal - cancellation.
   * @throws ScmOperationError `scm/patch-failed` when the file changed.
   */
  private async writeGuarded(file: { target: FsTarget; version?: FsVersion }, text: string, signal: AbortSignal): Promise<void> {
    try {
      await this.ctx.fs.writeText(file.target, text, file.version === undefined ? undefined : { kind: 'replaceIfVersion', version: file.version },
        signal)
    } catch (error) {
      if (error instanceof FsError && error.code === 'FS_STALE_VERSION') {
        throw new ScmOperationError('scm/patch-failed', 'The file changed since its conflicts were read.')
      }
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
      const operation = await readInProgress(gitDir, path => this.exists(path, signal))
      const trusted = await this.trustStore.isTrusted(await this.trustKey(root, repositoryRoot))
      return {
        snapshot: {
          kind: 'repository', root: repositoryRoot, head, stashCount, groups: groupRecords(records), truncated, trusted,
          ...operation === undefined ? {} : { operation },
        },
        gitDir,
      }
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
