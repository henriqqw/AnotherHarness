# 0004 — Sessions from GitHub issues and PR chips

| Field | Value |
| --- | --- |
| Status | draft |
| Area | workspace |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [privacy/0002 user data privacy by default](../privacy/0002-user-data-privacy-by-default.md), [workspace/0003](0003-workspace-sidebar-refresh.md) |

## Problem

Work often starts from a GitHub issue. The user copies the issue text into a new Session by hand, and nothing links the Session back to the issue or to the PR it produces.

## Goals

- Start a Session from a GitHub issue URL the user pastes, with the issue title and body as the first prompt context.
- Show a PR chip on a Workspace when its current branch has an open PR.

## Non-goals

- Background polling of GitHub, or any request the user did not cause.
- Writing to GitHub (comments, labels).

## User-visible behavior

- The Workspace menu gains "New Session from issue…": the user pastes an issue URL; the app fetches it with the user's own `gh` login, shows a preview, and on confirm starts a Session with the issue attached.
- The Workspace hover card gains "Check pull request": on click it looks up an open PR for the current branch and shows a chip `[PR #123 open]` linking to it.

## Acceptance criteria

- **AC-1** — Given a pasted issue URL, when the user confirms, then a Session starts in that Workspace with the issue title and body attached, and the Session records the issue URL.
- **AC-2** — Given no user action, then the app makes no request to GitHub.
- **AC-3** — Given "Check pull request", then the chip shows the open PR for the branch or "no open PR".
- **AC-4** — Given `gh` missing or signed out, then the action explains how to sign in and makes no other request.

## Contracts

- Host operations `workspace.issue.fetch` and `workspace.pullRequest.lookup`, running `gh` in the Workspace directory on explicit calls only. Depends on a Host-reported branch (follow-up of workspace/0003).

## Design

Using the user's `gh` keeps credentials out of the app; results are not cached beyond the open view.

## Risks and mitigations

- **Private issue content.** It stays in the Session log like any user-pasted text and is never sent elsewhere.

## Rollout

Ships as the default after approval.

## Implementation plan

1. Host branch report (workspace/0003 follow-up).
2. Issue fetch and Session start.
3. PR lookup chip.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/workspace/tests/github-issue.spec.ts` | ☐ |
| AC-2 | `packages/workspace/tests/github-issue.spec.ts` | ☐ |
| AC-3 | `packages/workspace/tests/github-issue.spec.ts` | ☐ |
| AC-4 | `packages/workspace/tests/github-issue.spec.ts` | ☐ |
