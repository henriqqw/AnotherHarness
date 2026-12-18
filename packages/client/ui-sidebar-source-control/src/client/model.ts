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

/** How the groups list their paths: flat with a directory hint, or under folder rows. */
export type ScmViewMode = 'list' | 'tree'

/** One node of a group's folder tree. */
export type ScmTreeNode =
  | {
    readonly kind: 'folder'
    /** Slash-separated folder path relative to the repository root. */
    readonly path: string
    /** The label: one folder name, or a chain of single-child folders joined by `/`, as VS Code compacts them. */
    readonly name: string
    readonly children: readonly ScmTreeNode[]
  }
  | { readonly kind: 'file'; readonly entry: ScmEntry }

interface MutableFolder {
  readonly folders: Map<string, MutableFolder>
  readonly files: ScmEntry[]
}

/**
 * Arrange a group's entries under folders. Folders come before files, each in
 * natural case-insensitive order; a folder whose only child is one folder is
 * merged with it into one row.
 * @param entries - the group's entries.
 * @returns the top-level nodes.
 */
export function treeOf(entries: readonly ScmEntry[]): ScmTreeNode[] {
  const root: MutableFolder = { folders: new Map(), files: [] }
  for (const entry of entries) {
    const segments = entry.path.replace(/\/$/, '').split('/')
    segments.pop()
    let folder = root
    for (const segment of segments) {
      let next = folder.folders.get(segment)
      if (next === undefined) {
        next = { folders: new Map(), files: [] }
        folder.folders.set(segment, next)
      }
      folder = next
    }
    folder.files.push(entry)
  }
  const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const build = (folder: MutableFolder, prefix: string): ScmTreeNode[] => {
    const folders = [...folder.folders].sort(([a], [b]) => order.compare(a, b)).map(([name, child]): ScmTreeNode => {
      let label = name
      let path = prefix === '' ? name : `${prefix}/${name}`
      let node = child
      for (;;) {
        const [only] = node.folders
        if (node.files.length > 0 || node.folders.size !== 1 || only === undefined) break
        label = `${label}/${only[0]}`
        path = `${path}/${only[0]}`
        node = only[1]
      }
      return { kind: 'folder', path, name: label, children: build(node, path) }
    })
    const files = [...folder.files]
      .sort((a, b) => order.compare(splitPath(a.path).name, splitPath(b.path).name))
      .map((entry): ScmTreeNode => ({ kind: 'file', entry }))
    return [...folders, ...files]
  }
  return build(root, '')
}

/** Fields every visible row carries. */
interface ScmRowBase {
  /** Stable across snapshots, so focus and collapsed state survive a refresh. */
  readonly key: string
  readonly group: ScmGroupId
  /** The ARIA tree level: 1 for group headers. */
  readonly level: number
}

/** A group header row. */
export interface ScmGroupRow extends ScmRowBase {
  readonly kind: 'group'
  readonly expanded: boolean
  readonly entries: readonly ScmEntry[]
}

/** A folder row (tree mode). */
export interface ScmFolderRow extends ScmRowBase {
  readonly kind: 'folder'
  readonly expanded: boolean
  readonly path: string
  readonly name: string
  /** Every entry below the folder. */
  readonly entries: readonly ScmEntry[]
  /** The key of the row it sits under. */
  readonly parent: string
}

/** A changed path's row. */
export interface ScmFileRow extends ScmRowBase {
  readonly kind: 'file'
  readonly entry: ScmEntry
  /** The key of the row it sits under. */
  readonly parent: string
}

/** One visible row of the view, in display order, as the keyboard walks them. */
export type ScmRow = ScmGroupRow | ScmFolderRow | ScmFileRow

/**
 * Every entry under a node.
 * @param node - a tree node.
 * @returns the node's entry, or every entry below the folder.
 */
function entriesUnder(node: ScmTreeNode): ScmEntry[] {
  return node.kind === 'file' ? [node.entry] : node.children.flatMap(entriesUnder)
}

/**
 * The rows the view draws: each group header, then its folders and files when
 * it is expanded. A row's key is stable across snapshots, so focus and
 * collapsed state survive a refresh.
 * @param status - the repository snapshot.
 * @param mode - list or tree.
 * @param collapsed - keys of collapsed groups and folders.
 * @returns the visible rows, in order.
 */
export function rowsOf(status: ScmRepositoryStatus, mode: ScmViewMode, collapsed: ReadonlySet<string>): ScmRow[] {
  const rows: ScmRow[] = []
  for (const { id, entries } of groupsOf(status)) {
    const groupKey = `group:${id}`
    const expanded = !collapsed.has(groupKey)
    rows.push({ kind: 'group', key: groupKey, group: id, level: 1, expanded, entries })
    if (!expanded) continue
    if (mode === 'list') {
      for (const entry of entries) rows.push({ kind: 'file', key: `file:${id}:${entry.path}`, group: id, level: 2, entry, parent: groupKey })
      continue
    }
    const walk = (nodes: readonly ScmTreeNode[], level: number, parent: string): void => {
      for (const node of nodes) {
        if (node.kind === 'file') {
          rows.push({ kind: 'file', key: `file:${id}:${node.entry.path}`, group: id, level, entry: node.entry, parent })
          continue
        }
        const key = `folder:${id}:${node.path}`
        const open = !collapsed.has(key)
        rows.push({ kind: 'folder', key, group: id, level, expanded: open, path: node.path, name: node.name, entries: entriesUnder(node), parent })
        if (open) walk(node.children, level + 1, key)
      }
    }
    walk(treeOf(entries), 2, groupKey)
  }
  return rows
}

/** A key the tree answers, as the WAI-ARIA tree view pattern assigns them. */
export type ScmTreeKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End'

/** What a key press asks of the tree. */
export type ScmTreeMove =
  | { readonly kind: 'focus'; readonly key: string }
  | { readonly kind: 'toggle'; readonly key: string }
  | { readonly kind: 'none' }

/**
 * Resolve a navigation key against the visible rows.
 * @param rows - the visible rows.
 * @param focused - the focused row's key.
 * @param key - the pressed key.
 * @returns the row to focus, the row to expand or collapse, or nothing.
 */
export function treeMove(rows: readonly ScmRow[], focused: string | undefined, key: ScmTreeKey): ScmTreeMove {
  if (rows.length === 0) return { kind: 'none' }
  const at = Math.max(0, rows.findIndex(row => row.key === focused))
  const row = rows[at]
  const focus = (index: number): ScmTreeMove => {
    const target = rows[Math.min(rows.length - 1, Math.max(0, index))]
    return target === undefined ? { kind: 'none' } : { kind: 'focus', key: target.key }
  }
  if (row === undefined) return { kind: 'none' }
  switch (key) {
    case 'ArrowUp': return focus(at - 1)
    case 'ArrowDown': return focus(at + 1)
    case 'Home': return focus(0)
    case 'End': return focus(rows.length - 1)
    case 'ArrowRight':
      if (row.kind === 'file') return { kind: 'none' }
      return row.expanded ? focus(at + 1) : { kind: 'toggle', key: row.key }
    case 'ArrowLeft':
      if (row.kind !== 'file' && row.expanded) return { kind: 'toggle', key: row.key }
      return row.kind === 'group' ? { kind: 'none' } : { kind: 'focus', key: row.parent }
  }
}

/** What the primary button under the commit box does, by VS Code's rules. */
export type ScmPrimaryAction =
  /** Commit; disabled when there is nothing to commit and nothing to publish or sync. */
  | { readonly kind: 'commit'; readonly enabled: boolean }
  /** Push the branch with `-u`: it has no upstream and nothing to commit. */
  | { readonly kind: 'publish'; readonly branch: string }
  /** Pull then push: the branch is behind or ahead of its upstream and nothing to commit. */
  | { readonly kind: 'sync'; readonly behind: number; readonly ahead: number }

/**
 * The primary button's state machine (spec 0006 AC-9): Commit when there is
 * anything to commit, Publish Branch when the branch has no upstream, Sync
 * Changes when it is behind or ahead, and a disabled Commit otherwise.
 * @param status - the repository snapshot.
 * @returns the action the button shows.
 */
export function primaryActionOf(status: ScmRepositoryStatus): ScmPrimaryAction {
  if (changeCount(status) > 0) return { kind: 'commit', enabled: true }
  const { head } = status
  if (head.kind !== 'branch') return { kind: 'commit', enabled: false }
  if (head.upstream === undefined) return { kind: 'publish', branch: head.name }
  const behind = head.behind ?? 0
  const ahead = head.ahead ?? 0
  if (behind > 0 || ahead > 0) return { kind: 'sync', behind, ahead }
  return { kind: 'commit', enabled: false }
}

/**
 * The branch a commit lands on, for the commit box's placeholder.
 * @param status - the repository snapshot.
 * @returns the branch name, or undefined when the head is detached.
 */
export function commitBranchOf(status: ScmRepositoryStatus): string | undefined {
  return status.head.kind === 'detached' ? undefined : status.head.name
}
