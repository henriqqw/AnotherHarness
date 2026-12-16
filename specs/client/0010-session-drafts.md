# 0010 — Session drafts

| Field | Value |
| --- | --- |
| Status | approved (owner, 2026-12-16) |
| Area | client |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [client/0013 Session tab bar](0013-session-tab-bar.md), composer drafts in `ui-conversation` |

## Problem

The composer already keeps an unsent draft per Session in the browser, but nothing shows where drafts are. A user who started typing in three Sessions forgets two of them.

## Goals

- Show which Sessions hold an unsent draft, in the sidebar and on tabs.
- A "Drafts" filter that lists them.

## Non-goals

- Syncing drafts across devices.
- Drafts for Sessions that do not exist yet beyond the current blank.

## User-visible behavior

- A Session with an unsent draft shows a `✎` mark on its sidebar row and its tab, with the draft's first line in the hover card.
- View options → Filter gains "Only drafts".
- Sending or clearing the draft removes the mark.

## Acceptance criteria

- **AC-1** — Given a non-empty draft, then the Session's row and tab show the draft mark with a text label.
- **AC-2** — Given the Only drafts filter, then only Sessions with drafts are listed.
- **AC-3** — Given a sent or cleared draft, then the mark disappears.

## Contracts

- `ui-conversation` exposes a read-only observable of Session ids with drafts through its inject hooks; no draft text leaves its owner except the first line for the hover card.

## Design

The draft store already persists per Session; the new observable is derived from it.

## Risks and mitigations

- **Whitespace-only drafts.** Trimmed drafts that are empty do not count.

## Rollout

Ships as the default after approval.

## Implementation plan

1. Draft observable.
2. Row, tab and hover marks.
3. Filter.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-workspace/tests/drafts.client.spec.tsx` | ☑ |
| AC-2 | `packages/client/ui-workspace/tests/drafts.client.spec.tsx` | ☑ |
| AC-3 | `packages/client/ui-workspace/tests/drafts.client.spec.tsx` | ☑ |
