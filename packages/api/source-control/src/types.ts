/** Browser-safe values of the `sourceControl` Remote namespace. */
import type {
  ScmCommit, ScmConflictChoice, ScmConflictRegion, ScmFileDiff, ScmRepositoryStatus, ScmUnavailable,
} from '@squidharness/squid-source-control/types'

export type {
  ScmCommit, ScmCommitFile, ScmConflict, ScmConflictChoice, ScmConflictRegion, ScmDiffHunk, ScmDiffRequest, ScmDiffSide, ScmEntry,
  ScmFileDiff, ScmGroups, ScmHead, ScmHunkSelection, ScmInProgress, ScmMessageInput, ScmRepositoryStatus, ScmResolveTarget,
  ScmSelectionAction, ScmSelectionRequest, ScmStatus, ScmUnavailable,
} from '@squidharness/squid-source-control/types'

/** A repository's status with the workspace's trust decision. */
export interface ScmRepositorySnapshot extends ScmRepositoryStatus {
  /** Whether the user trusted this workspace's repository to run its own commands (hooks, filters) during operations. */
  readonly trusted: boolean
}

/** One state of a Session workspace's repository, as Source Control views show it. */
export type ScmSnapshot =
  | ScmRepositorySnapshot
  | ScmUnavailable
  /** No usable git executable on the Host. */
  | { readonly kind: 'git-missing' }
  /** The read failed; `message` is the Host's explanation. The view keeps following and recovers on the next change. */
  | { readonly kind: 'failed'; readonly message: string }

/** One comparison a Source Control row opens, or why it could not be read. */
export type ScmDiffResult =
  | ScmFileDiff
  | ScmUnavailable
  /** No usable git executable on the Host. */
  | { readonly kind: 'git-missing' }
  /** The read failed; `message` is the Host's explanation. */
  | { readonly kind: 'failed'; readonly message: string }

/** A changed path an operation acts on. */
export interface ScmPathTarget {
  /** Repository-relative path. */
  readonly path: string
  /** The source path of a rename. */
  readonly origPath?: string
}

/** A path to discard, with whether Git tracks it: an untracked path is deleted. */
export interface ScmDiscardTarget extends ScmPathTarget {
  readonly untracked: boolean
}

/** A commit the view asks for. */
export interface ScmCommitInput {
  readonly message: string
  /** Replace the last commit instead of adding one; an empty message keeps the last one. */
  readonly amend?: boolean
}

/** One ref the branch picker lists. */
export interface ScmRefInfo {
  readonly kind: 'local' | 'remote' | 'tag'
  /** Short name: `main`, `origin/main`, `v1.0`. */
  readonly name: string
  /** Abbreviated commit. */
  readonly commit: string
  /** A local branch's upstream. */
  readonly upstream?: string
  /** True for the checked-out branch. */
  readonly current?: true
}

/** What the branch picker lists. */
export interface ScmRefList {
  readonly refs: readonly ScmRefInfo[]
  /** Remote names, for publishing a branch. */
  readonly remotes: readonly string[]
}

/** A checkout the branch picker asks for. */
export type ScmCheckoutInput =
  | { readonly kind: 'local'; readonly name: string }
  | { readonly kind: 'remote'; readonly name: string }
  | { readonly kind: 'detached'; readonly ref: string }
  | { readonly kind: 'create'; readonly name: string; readonly from?: string }

/** Options of a push. */
export interface ScmPushInput {
  /** Publish the branch to this remote with `-u`, when it has no upstream. */
  readonly publish?: { readonly remote: string; readonly branch: string }
}

/** One page of the Graph: the branch's history with its upstream's, and which commits are incoming or outgoing. */
export interface ScmHistory {
  /** Commits in Git's topological order, newest first. */
  readonly commits: readonly ScmCommit[]
  /** Commits only the upstream has (behind), newest first; empty without an upstream. */
  readonly incoming: readonly string[]
  /** Commits only the branch has (ahead), newest first; empty without an upstream. */
  readonly outgoing: readonly string[]
  /** Whether a later page exists. */
  readonly more: boolean
}

/** A working file's conflict regions, or why it has none to list. */
export type ScmConflictRead =
  | { readonly kind: 'conflicts'; readonly regions: readonly ScmConflictRegion[] }
  /** The file is gone, as when one side deleted it. */
  | { readonly kind: 'missing' }
  /** The file is not text, or larger than `diffMaxFileBytes`. */
  | { readonly kind: 'binary' }
  | { readonly kind: 'oversized' }

/** One Accept Current, Accept Incoming or Accept Both. */
export interface ScmConflictResolution {
  /** Slash-separated path relative to the repository root. */
  readonly path: string
  /** The region's index among the file's regions. */
  readonly index: number
  readonly choice: ScmConflictChoice
  /** The region as the tab showed it; the file must still hold it at that index. */
  readonly shown: ScmConflictRegion
}

/** The model a generated commit message would come from, or why there is none. */
export type ScmMessageModel =
  | { readonly kind: 'ready'; readonly provider: string; readonly model: string }
  /** The Host has no model runtime, or the Session has no model chosen. */
  | { readonly kind: 'unavailable' }

/** One piece of a generated commit message's stream. */
export type ScmMessageChunk =
  /** The request was sent: the model, and whether the diff was cut to `messageDiffMaxBytes`. */
  | { readonly kind: 'start'; readonly provider: string; readonly model: string; readonly truncated: boolean }
  | { readonly kind: 'text'; readonly text: string }
  /** The model finished; the message is complete. */
  | { readonly kind: 'done' }
  /** Nothing was sent, or the model failed; `message` says why. */
  | { readonly kind: 'failed'; readonly message: string }

declare module '@squidharness/squid-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** No usable git executable on the Host. */
    'scm/git-missing': Record<string, never>
    /** The workspace is not inside a git repository. */
    'scm/not-a-repository': Record<string, never>
    /** The operation can run repository commands and the workspace is not trusted. */
    'scm/untrusted': Record<string, never>
    /** Another git process holds the index lock; the lock file is left alone. */
    'scm/index-locked': Record<string, never>
    /** There is nothing to commit. */
    'scm/nothing-to-commit': Record<string, never>
    /** Local changes would be overwritten by the checkout. */
    'scm/checkout-would-overwrite': Record<string, never>
    /** The operation stopped at conflicts. */
    'scm/conflict': Record<string, never>
    /** The remote refused or lacked a credential. */
    'scm/auth-failed': Record<string, never>
    /** The remote has commits the branch lacks; pull first. */
    'scm/push-rejected': Record<string, never>
    /** The branch has no upstream to pull from or push to. */
    'scm/no-upstream': Record<string, never>
    /** Git refused a block or line patch, or the comparison changed since it was shown; the view reads it again. */
    'scm/patch-failed': Record<string, never>
    /** A file marked resolved still holds conflict markers. */
    'scm/markers-remain': Record<string, never>
    /** The command ran out of time. */
    'scm/timeout': Record<string, never>
    /** Git failed; the message is Git's own, trimmed and with credential-shaped text removed. */
    'scm/failed': Record<string, never>
  }
}
