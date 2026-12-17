/** Browser-safe source-control state: the checked-out head, changed entries in VS Code's groups, and unavailable states. */

/** The checked-out position of a repository. */
export type ScmHead =
  | {
    readonly kind: 'branch'
    readonly name: string
    /** The upstream branch, when one is configured. */
    readonly upstream?: string
    /** Commits on the branch and not on its upstream; present only when the upstream commit exists locally. */
    readonly ahead?: number
    /** Commits on the upstream and not on the branch; present with `ahead`. */
    readonly behind?: number
  }
  | { readonly kind: 'detached'; /** The first 7 characters of the commit id. */ readonly commit: string }
  | { readonly kind: 'unborn'; /** The branch the first commit will create. */ readonly name: string }

/** One entry's change, as source-control views letter it. */
export type ScmStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'type-changed' | 'untracked' | 'conflicted'

/** Git's two-letter code for an unmerged path, as `git status --short` documents it. */
export type ScmConflict = 'DD' | 'AU' | 'UD' | 'UA' | 'DU' | 'AA' | 'UU'

/** One changed path in one group. */
export interface ScmEntry {
  /** Slash-separated path relative to the repository root. */
  readonly path: string
  /** The source path of a rename or copy. */
  readonly origPath?: string
  readonly status: ScmStatus
  /** Present on Merge Changes entries. */
  readonly conflict?: ScmConflict
  /** Present when the path is a submodule. */
  readonly submodule?: true
}

/**
 * Changed paths grouped as VS Code's Source Control view groups them. A path
 * staged and then edited again is listed in both `index` and `workingTree`;
 * untracked paths are `workingTree` entries with status `untracked`.
 */
export interface ScmGroups {
  /** Unmerged paths. */
  readonly merge: readonly ScmEntry[]
  /** Differences between `HEAD` and the index (Staged Changes). */
  readonly index: readonly ScmEntry[]
  /** Differences between the index and the working tree, and untracked paths (Changes). */
  readonly workingTree: readonly ScmEntry[]
}

/** The status of one repository. */
export interface ScmRepositoryStatus {
  readonly kind: 'repository'
  /** Absolute repository root as Git reports it. */
  readonly root: string
  readonly head: ScmHead
  /** Number of stash entries. */
  readonly stashCount: number
  readonly groups: ScmGroups
  /** True when more paths changed than the entry limit and the groups list the first ones. */
  readonly truncated: boolean
}

/** Why a directory has no readable repository status. */
export type ScmUnavailable =
  | { readonly kind: 'not-a-repository' }
  /** Git refused a repository owned by another user; `message` is Git's own explanation. */
  | { readonly kind: 'dubious-ownership'; readonly message: string }
