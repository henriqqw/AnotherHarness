/**
 * Repository operations a Source Control view starts: the git commands for
 * stage, unstage, discard, commit and the branch and remote operations, a
 * per-repository queue that runs them one at a time, the classification of a
 * failed command into a code the view can act on, and the per-workspace trust
 * decision they require.
 *
 * Unlike reads, these commands run with the repository's configuration
 * active, because users expect their hooks and filters to run on commit and
 * checkout. That is why each one needs trust. Network commands keep every
 * prompt off, so a missing credential fails at once instead of waiting.
 */
import type { GitCommandResult, GitCommandRunner } from './status.ts'
import type { ScmInProgress } from './types.ts'
import { isRepositoryPath, UnsafeRepositoryPathError } from './diff.ts'

/** Environment for every operation: no prompt opens and messages stay in one locale, so failures can be classified. */
export const GIT_WRITE_ENV: Readonly<Record<string, string>> = {
  GIT_CONFIG_COUNT: '0',
  GIT_TERMINAL_PROMPT: '0',
  GCM_INTERACTIVE: 'never',
  GIT_ASKPASS: '',
  SSH_ASKPASS: '',
  SSH_ASKPASS_REQUIRE: 'never',
  LC_ALL: 'C',
}

/** What a failed operation means for the view. */
export type ScmFailureCode =
  | 'scm/index-locked'
  | 'scm/nothing-to-commit'
  | 'scm/checkout-would-overwrite'
  | 'scm/conflict'
  | 'scm/auth-failed'
  | 'scm/push-rejected'
  | 'scm/no-upstream'
  | 'scm/patch-failed'
  | 'scm/markers-remain'
  | 'scm/timeout'
  | 'scm/failed'

/** A failed operation with Git's message, trimmed and with credential-shaped text removed. */
export class ScmOperationError extends Error {
  override readonly name = 'ScmOperationError'

  /**
   * @param code - what the failure means.
   * @param message - Git's own explanation, redacted.
   */
  constructor(readonly code: ScmFailureCode, message: string) {
    super(message)
  }
}

/** User info in a URL (`https://user:token@host`), which Git echoes in some messages. */
const URL_USER_INFO = /(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/gi
/** Well-known token shapes (GitHub, GitLab). */
const TOKEN_SHAPES = /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|glpat-[A-Za-z0-9_-]{16,})\b/g
/** The value of an authorization header. */
const AUTHORIZATION = /\b(authorization:\s*(?:bearer|basic|token)\s+)\S+/gi

/**
 * Remove credential-shaped text from Git's output.
 * @param text - stderr or stdout of a command.
 * @returns the text with URL user info, authorization values and token shapes replaced by `[redacted]`.
 */
export function redactCredentials(text: string): string {
  return text.replace(URL_USER_INFO, '$1[redacted]@').replace(AUTHORIZATION, '$1[redacted]').replace(TOKEN_SHAPES, '[redacted]')
}

/** Longest message kept from a failed command. */
const MESSAGE_LIMIT = 2_000

/**
 * The part of a failed command's output worth showing: stderr, else stdout,
 * without hint lines, redacted and bounded.
 * @param result - the settled command.
 * @returns the message.
 */
export function failureText(result: Pick<GitCommandResult, 'stdout' | 'stderr'>): string {
  const source = result.stderr.trim() === '' ? result.stdout : result.stderr
  const lines = source.split(/\r?\n/).map(line => line.trimEnd()).filter(line => line.trim() !== '' && !line.startsWith('hint:'))
  const text = redactCredentials(lines.join('\n'))
  return text.length > MESSAGE_LIMIT ? `${text.slice(0, MESSAGE_LIMIT)}…` : text
}

/** Git's and the credential helpers' messages for a refused or missing credential. */
const AUTH_FAILURE = new RegExp([
  'Authentication failed', 'could not read (?:Username|Password)', 'terminal prompts disabled', 'Permission denied \\(publickey',
  'invalid credentials', 'HTTP Basic: Access denied', 'returned error: 40[13]',
].join('|'), 'i')

/**
 * Decide what a failed command means, from Git's C-locale messages.
 * @param result - the settled command.
 * @returns the failure code.
 */
export function classifyFailure(result: Pick<GitCommandResult, 'stdout' | 'stderr'>): ScmFailureCode {
  const text = `${result.stderr}\n${result.stdout}`
  if (/index\.lock'?: File exists|Unable to create '.*\.lock'/i.test(text)) return 'scm/index-locked'
  if (/nothing to commit|no changes added to commit|nothing added to commit/i.test(text)) return 'scm/nothing-to-commit'
  if (/would be overwritten by (?:checkout|merge)|Please commit your changes or stash them/i.test(text)) return 'scm/checkout-would-overwrite'
  if (/! \[(?:rejected|remote rejected)\]|non-fast-forward|fetch first|Updates were rejected/i.test(text)) return 'scm/push-rejected'
  if (AUTH_FAILURE.test(text)) return 'scm/auth-failed'
  if (/has no upstream branch|no tracking information|There is no tracking information/i.test(text)) return 'scm/no-upstream'
  if (/patch does not apply|patch failed:|corrupt patch/i.test(text)) return 'scm/patch-failed'
  if (/^CONFLICT|Automatic merge failed|fix conflicts and then commit|Merge conflict in/im.test(text)) return 'scm/conflict'
  return 'scm/failed'
}

/** A changed path an operation acts on. */
export interface ScmPathRequest {
  readonly path: string
  /** The source path of a rename; unstaging a rename must restore both paths. */
  readonly origPath?: string
}

/**
 * Check every path of a request before any command runs.
 * @param paths - repository-relative paths.
 * @returns the paths, deduplicated, in request order.
 * @throws UnsafeRepositoryPathError when a path is empty, absolute, climbs out, or names the git directory.
 */
export function checkedPaths(paths: readonly string[]): string[] {
  if (paths.length === 0) throw new UnsafeRepositoryPathError('no paths given')
  for (const path of paths) {
    // An untracked directory is listed with a trailing slash when untracked files are shown per directory.
    if (!isRepositoryPath(path.endsWith('/') ? path.slice(0, -1) : path)) throw new UnsafeRepositoryPathError(`refused path ${JSON.stringify(path)}`)
  }
  return [...new Set(paths)]
}

/**
 * Every path a request touches, with rename sources.
 * @param entries - the requested entries.
 * @returns the checked paths.
 */
function entryPaths(entries: readonly ScmPathRequest[]): string[] {
  return checkedPaths(entries.flatMap(entry => entry.origPath === undefined ? [entry.path] : [entry.path, entry.origPath]))
}

/**
 * `git add` for a selection; staging a conflicted path marks it resolved, as in VS Code.
 * @param entries - the selection.
 * @returns the git arguments, with every path after `--`.
 */
export function stageArgs(entries: readonly ScmPathRequest[]): string[] {
  return ['add', '-A', '--', ...entryPaths(entries)]
}

/**
 * Unstage a selection: `git restore --staged`, or `git rm --cached` before the first commit, which has no `HEAD` to restore from.
 * @param entries - the selection.
 * @param unborn - whether the branch has no commit yet.
 * @returns the git arguments, with every path after `--`.
 */
export function unstageArgs(entries: readonly ScmPathRequest[], unborn: boolean): string[] {
  const paths = entryPaths(entries)
  return unborn ? ['rm', '--cached', '-r', '-q', '--', ...paths] : ['restore', '--staged', '--', ...paths]
}

/** What discarding a selection runs, split as Git needs it. */
export interface DiscardPlan {
  /** `git restore --worktree` for tracked paths: the working file returns to the index. */
  readonly restore?: readonly string[]
  /** `git clean` for untracked paths, which deletes them. */
  readonly clean?: readonly string[]
}

/**
 * Split a discard into restoring tracked paths and deleting untracked ones.
 * @param entries - the selection, each with whether Git tracks it.
 * @returns the command arguments to run, in order.
 */
export function discardPlan(entries: readonly (ScmPathRequest & { readonly untracked: boolean })[]): string[][] {
  const tracked = entries.filter(entry => !entry.untracked)
  const untracked = entries.filter(entry => entry.untracked)
  return [
    ...tracked.length > 0 ? [['restore', '--worktree', '--', ...checkedPaths(tracked.map(entry => entry.path))]] : [],
    ...untracked.length > 0 ? [['clean', '-f', '-d', '-q', '--', ...checkedPaths(untracked.map(entry => entry.path))]] : [],
  ]
}

/** A commit request. */
export interface ScmCommitRequest {
  /** The message; read from standard input, never from the command line. */
  readonly message: string
  /** Replace the last commit instead of adding one. */
  readonly amend?: boolean
}

/**
 * `git commit` for a request. The message goes on standard input, so it can hold any text.
 * @param request - message and amend flag.
 * @returns the arguments and the standard input to pass.
 */
export function commitCommand(request: ScmCommitRequest): { readonly args: string[]; readonly stdin?: string } {
  const amend = request.amend === true
  if (request.message.trim() === '') {
    if (amend) return { args: ['commit', '--amend', '--no-edit'] }
    throw new ScmOperationError('scm/failed', 'A commit message is required.')
  }
  return { args: ['commit', ...amend ? ['--amend'] : [], '-F', '-'], stdin: request.message }
}

/** Git's rules for a branch name, checked before `git switch` sees it: `git check-ref-format --branch` covers the rest. */
const BRANCH_NAME = /^(?!-)(?!.*(?:\.\.|@\{|\/\/|\/\.|\.lock(?:\/|$)))[^\x00-\x20~^:?*[\\\x7f]+(?<![./])$/

/**
 * Whether a name can be a branch Git accepts and cannot be read as an option.
 * @param name - the requested name.
 * @returns true for a valid name.
 */
export function isBranchName(name: string): boolean {
  return name.length > 0 && name.length <= 255 && name !== '@' && BRANCH_NAME.test(name)
}

/**
 * Whether a ref the view sends (a branch, a remote branch, a tag or a commit) is safe to pass to Git.
 * @param ref - the ref.
 * @returns true when it cannot be read as an option and has no forbidden characters.
 */
export function isRefName(ref: string): boolean {
  return isBranchName(ref) || /^[0-9a-f]{4,64}$/i.test(ref)
}

/**
 * Serializes the operations of each repository: one runs, the others wait in
 * arrival order. Reads do not use the queue.
 */
export class RepositoryQueue {
  private readonly tails = new Map<string, Promise<unknown>>()

  /**
   * Run an operation after every earlier one on the same repository settles.
   * @param root - the repository root.
   * @param operation - the work to run.
   * @returns the operation's result.
   */
  run<T>(root: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(root) ?? Promise.resolve()
    const next = previous.then(operation, operation)
    const tail = next.catch(() => undefined)
    this.tails.set(root, tail)
    void tail.then(() => { if (this.tails.get(root) === tail) this.tails.delete(root) })
    return next
  }

  /**
   * Whether an operation is running or waiting on a repository.
   * @param root - the repository root.
   * @returns true while the queue holds work for it.
   */
  busy(root: string): boolean {
    return this.tails.has(root)
  }
}

/** Options of one operation command. */
export interface OperationRunOptions {
  /** Standard input. */
  readonly stdin?: string
  /** Overrides the runner's timeout, for network commands. */
  readonly timeoutMs?: number
  /** Variables layered over {@link GIT_WRITE_ENV}. */
  readonly env?: Readonly<Record<string, string>>
  readonly signal: AbortSignal
}

/**
 * Run one operation command and turn a nonzero exit into an {@link ScmOperationError}.
 * @param git - command runner.
 * @param cwd - repository directory.
 * @param args - git arguments.
 * @param options - standard input, timeout and cancellation.
 * @returns the settled command.
 * @throws ScmOperationError when Git fails or the command times out.
 */
export async function runOperation(
  git: GitCommandRunner, cwd: string, args: readonly string[], options: OperationRunOptions,
): Promise<GitCommandResult> {
  let result: GitCommandResult
  try {
    result = await git.run(args, {
      cwd, env: { ...GIT_WRITE_ENV, ...options.env }, signal: options.signal,
      ...options.stdin === undefined ? {} : { stdin: options.stdin },
      ...options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs },
    })
  } catch (error) {
    if (options.signal.aborted) throw error
    const message = error instanceof Error ? error.message : String(error)
    throw new ScmOperationError(/timed out/.test(message) ? 'scm/timeout' : 'scm/failed', redactCredentials(message))
  }
  if (result.exitCode !== 0) throw new ScmOperationError(classifyFailure(result), failureText(result))
  return result
}

/** Storage of the trust file's text. */
export interface TrustFileIo {
  /** @returns the file's text, or undefined when it does not exist. */
  read(): Promise<string | undefined>
  /** @param text - the new file content. */
  write(text: string): Promise<void>
}

/** The trust file's shape. */
interface TrustFile {
  readonly version: 1
  readonly trusted: readonly string[]
}

/**
 * The per-workspace trust decision, kept in a JSON file keyed by an opaque
 * workspace key (never a path). Until a workspace is trusted, operations that
 * can run repository commands are refused.
 */
export class TrustStore {
  private loaded: Promise<Set<string>> | undefined
  private tail: Promise<void> = Promise.resolve()

  /** @param io - where the decision is kept; undefined keeps it for this process only. */
  constructor(private readonly io?: TrustFileIo) {}

  /**
   * Whether a workspace is trusted.
   * @param key - the workspace key.
   * @returns true once the user trusted it.
   */
  async isTrusted(key: string): Promise<boolean> {
    return (await this.load()).has(key)
  }

  /**
   * Record trust for a workspace.
   * @param key - the workspace key.
   */
  trust(key: string): Promise<void> {
    return this.change(set => set.add(key))
  }

  /**
   * Withdraw trust for a workspace.
   * @param key - the workspace key.
   */
  revoke(key: string): Promise<void> {
    return this.change((set) => { set.delete(key) })
  }

  private load(): Promise<Set<string>> {
    this.loaded ??= (async () => {
      const text = await this.io?.read()
      if (text === undefined) return new Set<string>()
      try {
        const parsed: unknown = JSON.parse(text)
        const trusted = typeof parsed === 'object' && parsed !== null && 'trusted' in parsed ? parsed.trusted : undefined
        return new Set(Array.isArray(trusted) ? trusted.filter((key): key is string => typeof key === 'string') : [])
      } catch {
        // A damaged file trusts nothing; the next decision rewrites it.
        return new Set<string>()
      }
    })()
    return this.loaded
  }

  private change(mutate: (set: Set<string>) => void): Promise<void> {
    const run = async (): Promise<void> => {
      const set = await this.load()
      mutate(set)
      const file: TrustFile = { version: 1, trusted: [...set].sort() }
      await this.io?.write(`${JSON.stringify(file, null, 2)}\n`)
    }
    const next = this.tail.then(run, run)
    this.tail = next.catch(() => undefined)
    return next
  }
}

/** One ref the branch picker lists. */
export interface ScmRef {
  readonly kind: 'local' | 'remote' | 'tag'
  /** Short name: `main`, `origin/main`, `v1.0`. */
  readonly name: string
  /** Abbreviated commit the ref points at. */
  readonly commit: string
  /** The local branch's upstream, such as `origin/main`. */
  readonly upstream?: string
  /** True for the checked-out branch. */
  readonly current?: true
}

/** `git for-each-ref` arguments listing branches, remote branches and tags; NUL-separated fields, one ref per line. */
export const REFS_QUERY: readonly string[] = [
  'for-each-ref', '--sort=-committerdate',
  '--format=%(refname)%00%(objectname:short)%00%(upstream:short)%00%(HEAD)',
  'refs/heads', 'refs/remotes', 'refs/tags',
]

/** Ref namespace prefixes and the kind each lists. */
const REF_KINDS: readonly (readonly [string, ScmRef['kind']])[] = [['refs/heads/', 'local'], ['refs/remotes/', 'remote'], ['refs/tags/', 'tag']]

/**
 * Parse {@link REFS_QUERY} output. A remote's symbolic `HEAD` is skipped, as VS Code skips it.
 * @param stdout - the command's output.
 * @returns the refs: local branches, then remote branches, then tags, each most recent first.
 */
export function parseRefs(stdout: string): ScmRef[] {
  const refs: ScmRef[] = []
  for (const line of stdout.split('\n')) {
    const [full = '', commit = '', upstream = '', head = ''] = line.split('\0')
    const kind = REF_KINDS.find(([prefix]) => full.startsWith(prefix))
    if (kind === undefined) continue
    const name = full.slice(kind[0].length)
    if (kind[1] === 'remote' && name.endsWith('/HEAD')) continue
    refs.push({
      kind: kind[1], name, commit,
      ...upstream === '' ? {} : { upstream },
      ...head.trim() === '*' ? { current: true as const } : {},
    })
  }
  const order: Readonly<Record<ScmRef['kind'], number>> = { local: 0, remote: 1, tag: 2 }
  return refs.sort((a, b) => order[a.kind] - order[b.kind])
}

/** A checkout the branch picker asks for. */
export type ScmCheckoutRequest =
  /** Switch to a local branch. */
  | { readonly kind: 'local'; readonly name: string }
  /** Create a local branch tracking a remote branch and switch to it, as picking a remote branch does in VS Code. */
  | { readonly kind: 'remote'; readonly name: string }
  /** Detach at a tag or commit. */
  | { readonly kind: 'detached'; readonly ref: string }
  /** Create a branch, from the current commit or from `from`, and switch to it. */
  | { readonly kind: 'create'; readonly name: string; readonly from?: string }

/**
 * `git switch` for a checkout request.
 * @param request - what to check out.
 * @returns the git arguments.
 * @throws ScmOperationError when a name could be read as an option or is not a valid ref.
 */
export function checkoutArgs(request: ScmCheckoutRequest): string[] {
  const refuse = (name: string): never => { throw new ScmOperationError('scm/failed', `Not a valid branch or ref name: ${JSON.stringify(name)}`) }
  switch (request.kind) {
    case 'local':
      if (!isBranchName(request.name)) refuse(request.name)
      return ['switch', '--no-guess', request.name]
    case 'remote':
      if (!isBranchName(request.name)) refuse(request.name)
      return ['switch', '--track', request.name]
    case 'detached':
      if (!isRefName(request.ref)) refuse(request.ref)
      return ['switch', '--detach', request.ref]
    case 'create':
      if (!isBranchName(request.name)) refuse(request.name)
      if (request.from !== undefined && !isRefName(request.from)) refuse(request.from)
      return ['switch', '-c', request.name, ...request.from === undefined ? [] : [request.from]]
  }
}

/**
 * `git push` arguments: to the upstream, or publishing the branch to a remote with `-u`. Force is never offered.
 * @param publish - the remote and branch to publish, when the branch has no upstream.
 * @param publish.remote - the remote name.
 * @param publish.branch - the local branch name.
 * @returns the git arguments.
 * @throws ScmOperationError when a name could be read as an option.
 */
export function pushArgs(publish?: { readonly remote: string; readonly branch: string }): string[] {
  if (publish === undefined) return ['push']
  if (!isBranchName(publish.remote) || !isBranchName(publish.branch)) {
    throw new ScmOperationError('scm/failed', `Not a valid remote or branch name: ${JSON.stringify(publish)}`)
  }
  return ['push', '-u', publish.remote, publish.branch]
}

/**
 * `git stash push`, optionally with untracked files.
 * @param includeUntracked - stash untracked files too.
 * @returns the git arguments.
 */
export function stashArgs(includeUntracked: boolean): string[] {
  return ['stash', 'push', ...includeUntracked ? ['--include-untracked'] : []]
}

/** Arguments that abort each in-progress operation. */
export const ABORT_ARGS: Readonly<Record<ScmInProgress, readonly string[]>> = {
  merge: ['merge', '--abort'], rebase: ['rebase', '--abort'], 'cherry-pick': ['cherry-pick', '--abort'], revert: ['revert', '--abort'],
}

/** Arguments that continue an in-progress operation once no conflict is left; a merge concludes with a commit instead. */
export const CONTINUE_ARGS: Readonly<Partial<Record<ScmInProgress, readonly string[]>>> = {
  rebase: ['rebase', '--continue'], 'cherry-pick': ['cherry-pick', '--continue'], revert: ['revert', '--continue'],
}

/** Environment for continuing an operation: Git would otherwise open an editor for the message, which nothing can answer. */
export const CONTINUE_ENV: Readonly<Record<string, string>> = { GIT_EDITOR: 'true' }
