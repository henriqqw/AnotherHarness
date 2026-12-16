# 0005 — Workspace git branch chip

| Field | Value |
| --- | --- |
| Status | approved (owner, 2026-12-16) |
| Area | workspace |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [workspace/0003 sidebar refresh](0003-workspace-sidebar-refresh.md) (follow-up named there), [client/0005 retro terminal identity](../client/0005-retro-terminal-identity.md) |

## Problem

The Workspace sidebar shows each Workspace's name and path, but not which branch its folder is on. Users who keep several worktrees of one repository open as separate Workspaces cannot tell them apart without opening a terminal. The client cannot read the folder itself, because the Workspace lives on the Host.

## Goals

- The Host reports the current branch of each Workspace folder that is a git repository or worktree.
- The sidebar shows it as a small chip on the Workspace row, updated when the branch changes.
- Reading the branch never runs `git`, repository hooks or repository configuration.

## Non-goals

- Dirty state, ahead/behind counts or remote tracking. They need `git status`, which runs repository configuration (`core.fsmonitor`, filters), so they wait for a sandboxed design.
- Worktree rows grouped under a repository. A later spec can group by the common git directory this one reports.
- Switching branches from the sidebar.

## User-visible behavior

A Workspace row whose folder is on a branch shows `⎇ main` after the name, in the code font and the tertiary tone, truncated before the name is. A detached HEAD shows the short commit (`⎇ 3f2a9c1`). A folder that is not a repository shows nothing. The chip follows a `git switch` within a few seconds, without a reload.

## Acceptance criteria

- **AC-1** — Given a Workspace folder whose `.git/HEAD` reads `ref: refs/heads/<name>`, when the Workspace list is read, then its git state is `{ kind: 'branch', name }`.
- **AC-2** — Given a linked worktree whose `.git` is a file `gitdir: <path>`, then the branch is read from that git directory's `HEAD`, and a relative `gitdir` resolves against the Workspace folder.
- **AC-3** — Given a detached `HEAD` holding a commit id, then the git state is `{ kind: 'detached', commit }` with the first 7 characters.
- **AC-4** — Given a folder with no `.git`, an unreadable `HEAD`, a `HEAD` over 4 KiB or content in neither form, then the git state is absent and no error reaches the client.
- **AC-5** — Given the branch changes on disk, then the Workspace feed publishes the new state within 5 seconds, and an unchanged state publishes nothing.
- **AC-6** — Given the reader, then it never spawns a process: the implementation reads files only.
- **AC-7** — Given a Workspace row with a branch, then it shows the chip with the name as text and the `⎇` mark painted, and the row's accessible name gains the branch after the Workspace name.

## Contracts

- `WorkspaceView` (workspace-controller types) gains an optional `git?: WorkspaceGitState`, where `WorkspaceGitState = { kind: 'branch'; name: string } | { kind: 'detached'; commit: string }`. Optional, so older clients ignore it and older Hosts omit it.
- No new remote method: the state rides the existing Workspace feed.
- No session-log impact. No configuration field.

## Design

- **Reader** (`packages/api/workspace-controller/src/git-head.ts`): resolve `<folder>/.git`; if it is a file, parse one `gitdir:` line and resolve it; read `HEAD` with a 4 KiB cap; parse the two forms. Files only: running `git` would execute repository configuration from a folder the user may not trust.
- **Refresh**: the Host feed re-reads `HEAD` for every listed Workspace on a 3-second interval while at least one client is subscribed, and publishes only when a state changes. A file watcher was considered; watching `.git` directories across platforms (worktree indirection, editors replacing files) costs more than reading a few small files.
- **Client**: `ProjectRowItem` renders the chip from `workspace.git`; the `⎇` mark is a `::before` from a data attribute (client/0006 rule: ornament is painted, not text).

## Risks and mitigations

- **Slow or network folders.** Reads run off the feed's critical path with a short timeout; a failed or slow read leaves the last state in place.
- **Path disclosure.** The state carries only the branch name or short commit, never the git directory path.

## Rollout

No flag. Additive field.

## Implementation plan

1. Reader and its unit tests (AC-1..AC-4, AC-6).
2. Feed refresh and the `WorkspaceView.git` field (AC-5).
3. Sidebar chip and READMEs (AC-7).

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/api/workspace-controller/tests/git-head.host.spec.ts` | ☑ |
| AC-2 | `packages/api/workspace-controller/tests/git-head.host.spec.ts` | ☑ |
| AC-3 | `packages/api/workspace-controller/tests/git-head.host.spec.ts` | ☑ |
| AC-4 | `packages/api/workspace-controller/tests/git-head.host.spec.ts` | ☑ |
| AC-5 | `packages/api/workspace-controller/tests/feed.host.spec.ts` | ☑ |
| AC-6 | `packages/api/workspace-controller/tests/git-head.host.spec.ts` | ☑ |
| AC-7 | `packages/client/ui-workspace/tests/sidebar-refresh.client.spec.tsx` | ☑ |
