/**
 * What the Source Control view draws from one snapshot, as pure functions: the
 * groups VS Code shows (Merge Changes only when there are conflicts, Staged
 * Changes only when something is staged, Changes always), each row's letter
 * and tone, and the badge count.
 */
import type { ScmEntry, ScmRepositoryStatus, ScmStatus } from '@squidharness/squid-api-source-control/types'

/** A group of the view, in display order. */
export type ScmGroupId = 'merge' | 'index' | 'workingTree'

/** The colour family of a row's name and letter. */
export type ScmTone = 'modified' | 'added' | 'deleted' | 'conflicted'

/** One group as the view draws it. */
export interface ScmGroupView {
  readonly id: ScmGroupId
  readonly entries: readonly ScmEntry[]
}

/** The letter VS Code's git extension shows for each status. */
export const SCM_LETTERS: Readonly<Record<ScmStatus, string>> = {
  modified: 'M', added: 'A', deleted: 'D', renamed: 'R', copied: 'C', 'type-changed': 'T', untracked: 'U', conflicted: '!',
}

/** The tone of each status. */
export const SCM_TONES: Readonly<Record<ScmStatus, ScmTone>> = {
  modified: 'modified', 'type-changed': 'modified', added: 'added', renamed: 'added', copied: 'added', untracked: 'added',
  deleted: 'deleted', conflicted: 'conflicted',
}

/**
 * The groups to draw for a repository.
 * @param status - the repository snapshot.
 * @returns Merge Changes when there are conflicts, Staged Changes when something is staged, then Changes.
 */
export function groupsOf(status: ScmRepositoryStatus): ScmGroupView[] {
  const { merge, index, workingTree } = status.groups
  return [
    ...merge.length > 0 ? [{ id: 'merge' as const, entries: merge }] : [],
    ...index.length > 0 ? [{ id: 'index' as const, entries: index }] : [],
    { id: 'workingTree', entries: workingTree },
  ]
}

/**
 * Split a repository-relative path for a row.
 * @param path - slash-separated path relative to the repository root.
 * @returns the file name and its directory, empty at the root.
 */
export function splitPath(path: string): { readonly name: string; readonly directory: string } {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? { name: path, directory: '' } : { name: path.slice(slash + 1), directory: path.slice(0, slash) }
}

/**
 * The absolute path of an entry.
 * @param root - the repository root as the Host reports it.
 * @param path - slash-separated path relative to the root.
 * @returns the joined path, keeping the root's separator style.
 */
export function absolutePathOf(root: string, path: string): string {
  const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/'
  const base = root.replace(/[\\/]+$/, '')
  return `${base}${separator}${separator === '\\' ? path.replaceAll('/', '\\') : path}`
}

/**
 * How many changes the view counts on its badge: every path in any group, once.
 * @param status - the repository snapshot.
 * @returns the number of distinct changed paths.
 */
export function changeCount(status: ScmRepositoryStatus): number {
  const { merge, index, workingTree } = status.groups
  return new Set([...merge, ...index, ...workingTree].map(entry => entry.path)).size
}
