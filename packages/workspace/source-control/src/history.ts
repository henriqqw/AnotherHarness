/**
 * History reads for the Source Control Graph (specs/workspace/0007 AC-1, AC-2):
 * the branch's commits with its upstream's, which of them are incoming or
 * outgoing, and the paths one commit changed. Every command is a local read
 * under the read hardening; none reaches a remote, and none runs a program the
 * repository names (`--no-show-signature` keeps `log.showSignature` from
 * starting the signature program).
 */
import type { ScmCommit, ScmCommitFile, ScmStatus } from './types.ts'

/** Separates a commit's fields; `-z` separates commits with NUL. */
const FIELD = '\x1f'

/** Hash, parents, author name, strict ISO author date, ref names, subject: the subject last, so a stray separator in it stays text. */
const HISTORY_FORMAT = ['%H', '%P', '%an', '%aI', '%D', '%s'].join('%x1f')

/** A full object name: SHA-1 or SHA-256. */
const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/**
 * Whether a string is a full object name, the only form the Graph sends back.
 * @param value - the candidate.
 * @returns true for 40 or 64 lowercase hex digits.
 */
export function isCommitHash(value: string): boolean {
  return FULL_HASH.test(value)
}

/** One page of history. */
export interface HistoryPage {
  /** Most commits to list. */
  readonly limit: number
  /** Commits to skip, for the next page. */
  readonly skip: number
}

/**
 * The `git log` arguments for one page of the branch's history together with its upstream's.
 * @param page - how many commits, after how many.
 * @param upstream - whether the branch tracks an upstream whose commits join the history.
 * @returns the arguments, without the read hardening.
 */
export function historyArgs(page: HistoryPage, upstream: boolean): string[] {
  return [
    'log', '--topo-order', '-z', '--no-color', '--no-show-signature', `--format=${HISTORY_FORMAT}`,
    `--max-count=${page.limit}`, `--skip=${page.skip}`, 'HEAD', ...upstream ? ['@{upstream}'] : [], '--',
  ]
}

/**
 * Parse `git log -z` output in {@link historyArgs}' format.
 * @param stdout - the command's output.
 * @returns the commits in Git's order.
 * @throws Error when a record does not have the format's fields.
 */
export function parseHistory(stdout: string): ScmCommit[] {
  const commits: ScmCommit[] = []
  for (const record of stdout.split('\0')) {
    const trimmed = record.replace(/^\n/, '')
    if (trimmed === '') continue
    const [hash = '', parents = '', author = '', date = '', decorations = '', ...subject] = trimmed.split(FIELD)
    if (!isCommitHash(hash) || subject.length === 0) throw new Error('git log printed a record outside the history format')
    commits.push({
      hash,
      parents: parents === '' ? [] : parents.split(' '),
      author,
      date,
      subject: subject.join(FIELD),
      refs: decorations === '' ? [] : decorations.split(', ').map(ref => ref.replace(/^HEAD -> /, '')),
    })
  }
  return commits
}

/** The `git rev-list` arguments that tell outgoing (`<`) from incoming (`>`) commits. */
export const AHEAD_BEHIND_ARGS: readonly string[] = ['rev-list', '--topo-order', '--left-right', 'HEAD...@{upstream}', '--']

/** The commits only the branch has, and only its upstream has. */
export interface AheadBehind {
  readonly outgoing: string[]
  readonly incoming: string[]
}

/**
 * Parse {@link AHEAD_BEHIND_ARGS}' output.
 * @param stdout - one `<hash` or `>hash` line per commit.
 * @param limit - most hashes kept on each side.
 * @returns outgoing and incoming hashes.
 */
export function parseAheadBehind(stdout: string, limit: number): AheadBehind {
  const outgoing: string[] = []
  const incoming: string[] = []
  for (const line of stdout.split('\n')) {
    const hash = line.slice(1).trim()
    if (!isCommitHash(hash)) continue
    if (line.startsWith('<') && outgoing.length < limit) outgoing.push(hash)
    else if (line.startsWith('>') && incoming.length < limit) incoming.push(hash)
  }
  return { outgoing, incoming }
}

/**
 * The `git diff-tree` arguments that list one commit's changed paths against its first parent.
 * @param hash - the commit, a full object name.
 * @param parent - its first parent; undefined for a root commit.
 * @returns the arguments, without the read hardening.
 * @throws Error when a name is not a full object name.
 */
export function commitFilesArgs(hash: string, parent: string | undefined): string[] {
  if (!isCommitHash(hash) || (parent !== undefined && !isCommitHash(parent))) throw new Error('commit names must be full object names')
  const common = ['diff-tree', '--no-commit-id', '-r', '-z', '-M', '--no-color', '--name-status', '--no-ext-diff', '--no-textconv']
  return parent === undefined ? [...common, '--root', hash, '--'] : [...common, parent, hash, '--']
}

/** Git's name-status letters, as the status model names them. */
const NAME_STATUS: Readonly<Record<string, ScmStatus>> = {
  M: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'copied', T: 'type-changed',
}

/**
 * Parse `git diff-tree -z --name-status` output.
 * @param stdout - NUL-separated status and path fields.
 * @returns each changed path, with a rename's or copy's source.
 * @throws Error when a status letter is unknown.
 */
export function parseCommitFiles(stdout: string): ScmCommitFile[] {
  const fields = stdout.split('\0')
  const files: ScmCommitFile[] = []
  for (let index = 0; index < fields.length; index++) {
    const code = fields[index] ?? ''
    if (code === '') continue
    const status = NAME_STATUS[code.charAt(0)]
    if (status === undefined) throw new Error(`git diff-tree printed an unknown status ${JSON.stringify(code)}`)
    if (status === 'renamed' || status === 'copied') {
      const origPath = fields[index + 1] ?? ''
      const path = fields[index + 2] ?? ''
      index += 2
      files.push({ path, origPath, status })
    } else {
      files.push({ path: fields[index + 1] ?? '', status })
      index += 1
    }
  }
  return files
}
