/**
 * The working tree's current git status, for source-control decorations in
 * file trees: which files are modified, added, deleted, untracked, or in
 * conflict compared with HEAD and the index. Ignored files are left out.
 */
import { resolve } from 'node:path'
import { readStatusRecords, StatusOutputTooLargeError, type StatusRecord } from '@squidharness/squid-source-control'
import type { GitRunner } from './git.ts'
import { toPosix } from './paths.ts'

/** One file's working-tree state, as source-control views letter it (M, A, D, U, C). */
export type GitFileState = 'modified' | 'added' | 'deleted' | 'untracked' | 'conflicted'

/** One changed file. */
export interface GitStatusEntry {
  /** Absolute, slash-separated path of the file. */
  absolutePath: string
  /** Its state. */
  state: GitFileState
}

/** The status of the repository enclosing a directory. */
export interface GitStatus {
  /** Whether the directory is inside a git repository; false yields no entries. */
  repository: boolean
  /** Changed files in git's order, capped at `limit`. */
  entries: GitStatusEntry[]
  /** True when more files changed than `limit`. */
  truncated: boolean
}

/** The empty status of a directory outside any repository. */
const NO_REPOSITORY: GitStatus = { repository: false, entries: [], truncated: false }

/**
 * Classify one `XY` code as `git status --short` prints it.
 * @param code - the two status letters, a space for an unchanged side.
 * @returns the file state.
 */
export function stateOf(code: string): GitFileState {
  if (code === '??') return 'untracked'
  if (code.includes('U') || code === 'AA' || code === 'DD') return 'conflicted'
  if (code.includes('D')) return 'deleted'
  if (code[0] === 'A') return 'added'
  return 'modified'
}

/**
 * Classify one status record.
 * @param record - a record from the hardened status read; ordinary records use `.` for an unchanged side.
 * @returns the file state.
 */
export function stateOfRecord(record: StatusRecord): GitFileState {
  if (record.kind === 'untracked') return 'untracked'
  if (record.kind === 'unmerged') return 'conflicted'
  return stateOf(record.xy.replaceAll('.', ' '))
}

/**
 * Read the working-tree status of the repository enclosing a directory. The
 * read runs none of the commands the repository's own configuration names
 * (file-system monitor, filter drivers, hooks); see
 * `@squidharness/squid-source-control`.
 * @param git - command runner.
 * @param cwd - absolute directory inside the repository.
 * @param limit - most entries to return.
 * @param signal - cancellation.
 * @returns the status. A directory outside any repository, or in one Git refuses as owned by
 *   another user, yields `repository: false`; a status too large for the output cap yields no
 *   entries and `truncated: true`.
 * @throws when git fails for another reason, or the repository's configuration cannot be neutralized.
 */
export async function readGitStatus(git: GitRunner, cwd: string, limit: number, signal: AbortSignal): Promise<GitStatus> {
  let read
  try {
    read = await readStatusRecords(git, cwd, { limit, untrackedFiles: 'all', renames: false }, signal)
  } catch (error) {
    if (error instanceof StatusOutputTooLargeError) return { repository: true, entries: [], truncated: true }
    throw error
  }
  if (read.kind !== 'repository') return NO_REPOSITORY
  return {
    repository: true,
    entries: read.records.map(record => ({ absolutePath: toPosix(resolve(read.root, record.path)), state: stateOfRecord(record) })),
    truncated: read.truncated,
  }
}
