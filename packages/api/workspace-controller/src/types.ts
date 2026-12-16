/**
 * Browser-safe request, result, and state-stream vocabulary for the Workspace
 * and directory-picking Remote namespaces this package owns. The picking seam
 * declares its own listing types, so they are re-exported here rather than
 * restated: a browser consumer reads the very declaration the backend answers.
 */

import type { SessionId } from '@squidharness/squid-session/types'
import type { SessionActivity, WorkspaceId } from '@squidharness/squid-workspace/types'

export type { WorkspaceId } from '@squidharness/squid-workspace/types'
export type {
  SessionActivity, SessionActivityItem, SessionActivityKind, SessionActivityKindMap,
} from '@squidharness/squid-workspace/types'
import type { DirectoryUnreachableReason } from '@squidharness/squid-host-directory-picker/types'

export type {
  DirectoryEntry, DirectoryHostKind, DirectoryListing, DirectoryPlace, DirectoryPlaceKind, DirectoryPlaces,
  DirectoryPlaceStatus, DirectoryUnreachableReason,
} from '@squidharness/squid-host-directory-picker/types'

/**
 * Branch or detached commit a Workspace folder's git `HEAD` names, read from
 * files only. It never carries the git directory path.
 */
export type WorkspaceGitState =
  | { readonly kind: 'branch'; readonly name: string }
  /** `commit` holds the first 7 characters of the commit id. */
  | { readonly kind: 'detached'; readonly commit: string }

/** One durable Workspace projected for browser consumers. */
export interface WorkspaceView {
  readonly workspaceId: WorkspaceId
  /** Canonical host directory path. */
  readonly path: string
  /** User-visible title. */
  readonly title: string
  /** Sessions accounted to this Workspace in manual order. */
  readonly sessionIds: readonly SessionId[]
  /** ISO-8601 creation instant. */
  readonly createdAt: string
  /** ISO-8601 last-mutation instant. */
  readonly updatedAt: string
  /**
   * Current branch of the folder when it is a git repository or worktree;
   * absent otherwise, and from Hosts that predate the field.
   */
  readonly git?: WorkspaceGitState
}

declare module '@squidharness/squid-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The requested directory cannot back a Workspace. */
    'workspace/invalid-path': { readonly path: string }
    /** Another Workspace already uses the requested name. */
    'workspace/name-conflict': { readonly name: string }
    /**
     * The Session still has running work — its own turn, a subagent, a
     * background job, or an active schedule — so archiving was refused
     * without a write; `activity` names what must stop first.
     */
    'workspace/session-active': {
      readonly sessionId: SessionId
      readonly activity: readonly SessionActivity[]
    }
    /** The Session or its anchor is not in the Workspace's manual order. */
    'workspace/move-invalid': {
      readonly workspaceId: WorkspaceId
      readonly sessionId: SessionId
      readonly beforeSessionId?: SessionId
    }
    /** The text is not a `https://github.com/<owner>/<repo>/issues/<number>` URL. */
    'workspace/issue-url-invalid': { readonly url: string }
    /**
     * The GitHub CLI cannot act for the user: `missing` when `gh` is not
     * installed, `signed-out` when it has no login. No request left the machine.
     */
    'workspace/github-unavailable': { readonly reason: WorkspaceGitHubUnavailableReason }
    /** `gh` ran and failed, or answered with output the Host cannot read. */
    'workspace/github-failed': {}
    /** The verb needs an interaction the composed backend does not serve. */
    'directory-picker/unavailable': { readonly capability: string }
    /** The target is not fully qualified, or the backend cannot list it. */
    'directory-picker/unreadable': { readonly path: string }
    /** The path cannot reach this host, or its listing did not answer in time. */
    'directory-picker/unreachable': { readonly path: string; readonly reason: DirectoryUnreachableReason }
    /** A child of that name is already there. */
    'directory-picker/exists': { readonly path: string }
    /** The parent is not fully qualified, the name is not one segment, or creation failed. */
    'directory-picker/create-failed': { readonly path: string }
  }
}

/** Why the GitHub CLI cannot serve a request. */
export type WorkspaceGitHubUnavailableReason = 'missing' | 'signed-out'

/** GitHub issue the user asked to start a Session from (specs/workspace/0004). */
export interface WorkspaceIssueFetchRequest {
  /** Workspace whose directory runs `gh`. */
  readonly workspaceId: WorkspaceId
  /** Pasted `https://github.com/<owner>/<repo>/issues/<number>` URL. */
  readonly url: string
}

/** One GitHub issue as `gh` reported it; not cached beyond the open view. */
export interface WorkspaceIssue {
  /** Canonical issue URL. */
  readonly url: string
  readonly number: number
  readonly title: string
  /** Markdown body; empty when the issue has none. */
  readonly body: string
  /** GitHub state, for example `OPEN` or `CLOSED`. */
  readonly state: string
}

/** Issue fetch result. */
export interface WorkspaceIssueValue {
  readonly issue: WorkspaceIssue
}

/** Open pull request lookup for a Workspace's current branch. */
export interface WorkspacePullRequestLookupRequest {
  readonly workspaceId: WorkspaceId
}

/** One open pull request whose head is the looked-up branch. */
export interface WorkspacePullRequest {
  readonly number: number
  readonly url: string
  readonly title: string
}

/**
 * Pull request lookup result. `branch` is absent when the Workspace folder is
 * not on a branch, in which case no request was made; `pullRequest` is absent
 * when the branch has no open pull request.
 */
export interface WorkspacePullRequestValue {
  readonly branch?: string
  readonly pullRequest?: WorkspacePullRequest
}

/** Existing directory requested for Workspace adoption. */
export interface WorkspaceCreateRequest {
  readonly path: string
}

/** Created or previously registered Workspace. */
export interface WorkspaceCreateValue {
  readonly workspace: WorkspaceView
  readonly created: boolean
}

/** Workspace title mutation. */
export interface WorkspaceRenameRequest {
  readonly workspaceId: WorkspaceId
  readonly title: string
}

/** Workspace mutation returning the complete changed row. */
export interface WorkspaceValue {
  readonly workspace: WorkspaceView
}

/** Workspace registration deletion. */
export interface WorkspaceDeleteRequest {
  readonly workspaceId: WorkspaceId
}

/** Receipt after one Workspace registration is deleted. */
export interface WorkspaceDeleteValue {
  readonly deleted: true
}

/** DOM-insertBefore-like Workspace order mutation. */
export interface WorkspaceInsertBeforeRequest {
  readonly workspaceId: WorkspaceId
  readonly beforeWorkspaceId?: WorkspaceId
}

/** Complete Workspace registry order after a mutation. */
export interface WorkspaceOrderValue {
  readonly workspaceIds: readonly WorkspaceId[]
}

/** DOM-insertBefore-like Session membership order mutation. */
export interface WorkspaceInsertSessionBeforeRequest {
  readonly workspaceId: WorkspaceId
  readonly sessionId: SessionId
  readonly beforeSessionId?: SessionId
}

/** Session requested for archival from Workspace grouping surfaces. */
export interface WorkspaceArchiveSessionRequest {
  readonly sessionId: SessionId
  /**
   * Stop the Session's running work — its turn, subagent descendants, owned
   * background jobs, and active schedules — instead of refusing the archive
   * as `workspace/session-active`. The stops are requested before the
   * archive write and are not awaited; the response arrives once the archive
   * set is durable.
   */
  readonly stopActivity?: boolean
}

/** Session requested for restoration from the archived Session list. */
export interface WorkspaceUnarchiveSessionRequest {
  readonly sessionId: SessionId
}

/** Complete archived Session set after a mutation. */
export interface WorkspaceArchiveValue {
  readonly archivedSessionIds: readonly SessionId[]
}

/** Session requested for pinning ahead of unpinned Sessions on grouping surfaces. */
export interface WorkspacePinSessionRequest {
  readonly sessionId: SessionId
}

/** Session requested for removal from the pin set. */
export interface WorkspaceUnpinSessionRequest {
  readonly sessionId: SessionId
}

/** Complete pinned Session set after a mutation, most recently pinned first. */
export interface WorkspacePinValue {
  readonly pinnedSessionIds: readonly SessionId[]
}

/** Complete reconnect baseline for Workspace browser state. */
export interface WorkspaceBaseline {
  readonly items: readonly WorkspaceView[]
  readonly archivedSessionIds: readonly SessionId[]
  /** Registry-global pin set, most recently pinned first. */
  readonly pinnedSessionIds: readonly SessionId[]
}

/** One ordered Workspace change after a generation's baseline. */
export type WorkspaceFollowIncrement =
  | { readonly type: 'upsert'; readonly workspace: WorkspaceView }
  | { readonly type: 'remove'; readonly workspaceId: WorkspaceId }
  | { readonly type: 'order'; readonly workspaceIds: readonly WorkspaceId[] }
  | { readonly type: 'archived'; readonly archivedSessionIds: readonly SessionId[] }
  | { readonly type: 'pinned'; readonly pinnedSessionIds: readonly SessionId[] }

/** Workspace state stream; every generation starts with exactly one baseline. */
export type WorkspaceFollowFrame =
  | { readonly type: 'baseline'; readonly value: WorkspaceBaseline }
  | WorkspaceFollowIncrement
