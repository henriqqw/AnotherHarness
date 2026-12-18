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
/** A multi-step operation Git has in progress, which stops at conflicts until it is continued or aborted. */
export type ScmInProgress = 'merge' | 'rebase' | 'cherry-pick' | 'revert'

export interface ScmRepositoryStatus {
  readonly kind: 'repository'
  /** Absolute repository root as Git reports it. */
  readonly root: string
  readonly head: ScmHead
  /** The operation in progress, read from the marker files in the git directory. */
  readonly operation?: ScmInProgress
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

/**
 * Which comparison a row opens, as VS Code's groups define it: Changes compare
 * the index with the working file, Staged Changes compare `HEAD` with the
 * index, and Merge Changes compare `HEAD` with the working file. A Graph
 * commit's file compares the commit's first parent with the commit.
 */
export type ScmDiffSide = 'working-tree' | 'index' | 'merge' | 'commit'

/** One row's comparison request. */
export interface ScmDiffRequest {
  /** Slash-separated path relative to the repository root. */
  readonly path: string
  readonly side: ScmDiffSide
  /** The source path of a rename or copy in this group; the old side is read from it. */
  readonly origPath?: string
  /** The commit, a full object name, when `side` is `commit`. */
  readonly commit?: string
}

/** One commit of the Source Control Graph. */
export interface ScmCommit {
  /** Full object name. */
  readonly hash: string
  /** Parent object names, the first parent first; empty for a root commit. */
  readonly parents: readonly string[]
  readonly author: string
  /** Author date, strict ISO 8601. */
  readonly date: string
  readonly subject: string
  /** Branches, remote branches and tags pointing at the commit (`tag: v1` for a tag), as Git decorates them. */
  readonly refs: readonly string[]
}

/** One path a commit changed against its first parent. */
export interface ScmCommitFile {
  readonly path: string
  /** A rename's or copy's source path. */
  readonly origPath?: string
  readonly status: ScmStatus
}

/** One unified-diff hunk; each line starts with `+`, `-`, or a space. */
export interface ScmDiffHunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: string[]
}

/**
 * What a comparison's line action does: stage and discard act on a Changes
 * comparison (index against working file), unstage on a Staged Changes one
 * (`HEAD` against index).
 */
export type ScmSelectionAction = 'stage' | 'unstage' | 'discard'

/** The changes picked in one hunk of a comparison. */
export interface ScmHunkSelection {
  /** The hunk's index in the comparison. */
  readonly hunk: number
  /** The hunk as the comparison showed it; a fresh read must hold the same hunk at the same index. */
  readonly shown: ScmDiffHunk
  /** Indexes into `shown.lines` of the picked `+` and `-` lines; omitted for the whole hunk. */
  readonly lines?: readonly number[]
}

/** A block or line action on one path's comparison. */
export interface ScmSelectionRequest {
  /** Slash-separated path relative to the repository root. */
  readonly path: string
  /** A staged rename's source path; the old side is read from it. */
  readonly origPath?: string
  readonly action: ScmSelectionAction
  /** The picked changes, at most one entry per hunk. */
  readonly selection: readonly ScmHunkSelection[]
}

/** Which side of a conflict to keep: Accept Current, Accept Incoming or Accept Both (current, then incoming). */
export type ScmConflictChoice = 'current' | 'incoming' | 'both'

/** One conflict region of a working file, as the comparison tab lists it. */
export interface ScmConflictRegion {
  /** 1-based line of the `<<<<<<<` marker. */
  readonly start: number
  /** 1-based line of the `>>>>>>>` marker. */
  readonly end: number
  /** The text after `<<<<<<<`, such as `HEAD`. */
  readonly currentLabel: string
  /** The text after `>>>>>>>`, such as the merged branch. */
  readonly incomingLabel: string
  /** The current side's lines, without line terminators. */
  readonly current: readonly string[]
  /** The common ancestor's lines, when the file was written with diff3 markers. */
  readonly base?: readonly string[]
  /** The incoming side's lines, without line terminators. */
  readonly incoming: readonly string[]
}

/** A conflict path to mark resolved: kept as the working tree holds it, or removed (a file one side deleted). */
export interface ScmResolveTarget {
  /** Slash-separated path relative to the repository root. */
  readonly path: string
  /** Remove the path instead of keeping it. */
  readonly remove?: boolean
}

/** The staged changes a generated commit message is drafted from. */
export interface ScmMessageInput {
  /** How many paths are staged. */
  readonly files: number
  /** One `<letter> <path>` line per staged path, `<letter> <source> -> <path>` for a rename or copy. */
  readonly summary: readonly string[]
  /** The staged unified diff, cut to the byte budget at a line boundary. */
  readonly diff: string
  /** Whether the diff was cut. */
  readonly truncated: boolean
}

/** A file comparison, in the shape the workspace-changes review renders. */
export type ScmFileDiff =
  | {
    kind: 'text'
    /** The requested path. */
    path: string
    /** The path as shown, with the source of a rename. */
    display: string
    /** Whether the old side exists. */
    before: boolean
    /** Whether the new side exists. */
    after: boolean
    /** Hunks in file order; empty when both sides hold the same lines. */
    hunks: ScmDiffHunk[]
    /** True when the line comparison timed out and every line is shown as replaced. */
    coarse: boolean
  }
  /** A side holding a NUL byte; no lines are served. */
  | { kind: 'binary'; path: string; display: string }
  /** A side larger than the read limit; no lines are served. */
  | { kind: 'oversized'; path: string; display: string }
