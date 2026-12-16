# 0003 — Workspace sidebar refresh

| Field | Value |
| --- | --- |
| Status | approved |
| Area | workspace |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [client/0013 Session tab bar](../client/0013-session-tab-bar.md), [client/0005 retro terminal identity](../client/0005-retro-terminal-identity.md), [client/0006 pixel chat and motion](../client/0006-pixel-chat-and-motion.md) |

## Problem

The Workspace sidebar still speaks the old identity: every Workspace has the same hollow dot, and nothing tells two Workspaces apart at a glance. A user can only group by Workspace or list everything flat, so they have no "what did I touch today" view. A Workspace they use every day can sit anywhere in the list. Status reads only by color, so "waiting for you" and "failed" look like any other dot.

## Goals

- Tell Workspaces apart at a glance: a glyph with the Workspace initial and an optional accent color.
- Keep important Workspaces at the top with a pin.
- A "By date" view that buckets Sessions into Pinned, Today, Yesterday, Previous 7 days and Older.
- Status that reads without color: a braille spinner while running, `!` while waiting, `×` on failure.

## Non-goals

- Git branch chips and worktree rows. They need the Host to report a Workspace's repository state, which is a Host and wire contract of its own (follow-up spec).
- Syncing colors and pins across browsers or devices. They are browser-local view preferences, like group expansion.
- Custom colors beyond the five palette accents.

## User-visible behavior

- Each Workspace header starts with a small square holding the Workspace initial. It is outlined at rest and filled while it holds the current Session. The ungrouped bucket keeps a small empty square.
- The Workspace menu (`…`) gains Pin workspace / Unpin workspace and a Color submenu: Default, Red, Amber, Green, Blue, White. A color tints the glyph's outline and fill.
- Pinned Workspaces lead the list in the order they were pinned and show a pin mark after their title. Dragging still reorders the rest.
- View options gain "By date". It lists Sessions under bracketed headers `[ PINNED ]`, `[ TODAY ]`, `[ YESTERDAY ]`, `[ PREVIOUS 7 DAYS ]`, `[ OLDER ]`, newest first, by local calendar day. Empty buckets are hidden. Rows keep their actions but are not draggable in this view.
- Status dots everywhere: `!` in amber while a Session waits for an approval, plan review or answer; `×` in red on failure. Running stays the braille spinner and done stays the green square.

## Acceptance criteria

- **AC-1** — Given the By date view, then Sessions appear under non-empty buckets in the order Pinned, Today, Yesterday, Previous 7 days, Older by local calendar day, newest first. A blank Session counts as today, and the rows are not draggable.
- **AC-2** — Given a Workspace, then its glyph shows the first letter or digit of the Workspace name, uppercased, or `·` when the name has none. The initial is painted and never enters the row's text.
- **AC-3** — Given pinned Workspaces, then they lead the list in pin order, the rest keep Host order, and a pin mark labels them for assistive technology.
- **AC-4** — Given a Workspace color, then its glyph carries that accent. Colors and pins are stored per Workspace in the browser and dropped when the Workspace is removed.
- **AC-5** — Given a waiting or failed state, then the state dot paints `!` or `×` as decoration, so no glyph enters text.

## Contracts

- `SessionGroupBy` gains `'date'`.
- The persisted view store `squid.workspace.view.v5` gains optional `workspaceColors` and `pinnedWorkspaces`. Older stored values lack them and read as empty, so the key does not change.
- New store actions `setWorkspaceColor` and `setWorkspacePinned`.
- New pure helpers in `tree.ts`: `bucketByDate`, `workspaceInitial`, `pinnedFirst`.
- `StateDot` keeps its props; `warning` and `error` change appearance only.
- No Host, Session-log or wire change.

## Design

Date buckets are computed from the flat row derivation, so archive filters, pins and the current blank behave as in the flat list. Buckets use local midnight, not 24-hour windows, so "Yesterday" means the previous calendar day.

Colors and pins are view preferences in the existing persisted view store, next to group expansion. `retainAccountKeys` already prunes per-Workspace state when Workspaces disappear and now prunes these too. Pinned order is applied in the browser over the Host order; Workspace drag targets are ids, so dragging still writes the Host order.

Glyph initials and status glyphs are painted with CSS `content`, following client/0006's rule that ornament never enters text, selection or copy.

## Risks and mitigations

- **Browser-local pins and colors do not follow the user to another device.** This is stated as a non-goal; a Host-durable version can reuse the same UI later.
- **Snapshot suites change with the glyph.** They are re-recorded with this change.

## Rollout

Ships as the default. Users who never pin or color see only the new glyphs. No upgrade guide is needed.

## Implementation plan

1. Pure helpers and store actions with tests.
2. Workspace header glyph, menu and pin mark.
3. By date view.
4. Status glyphs in `StateDot`.
5. Follow-up: Host-reported git branch ([workspace/0005](0005-workspace-git-branch.md), draft) and worktrees per Workspace.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-workspace/tests/sidebar-refresh.client.spec.tsx`, `packages/client/ui-workspace/tests/workspace-browser.client.spec.tsx` | ☑ |
| AC-2 | `packages/client/ui-workspace/tests/sidebar-refresh.client.spec.tsx`, `packages/client/ui-workspace/tests/workspace-browser.client.spec.tsx` | ☑ |
| AC-3 | `packages/client/ui-workspace/tests/sidebar-refresh.client.spec.tsx`, `packages/client/ui-workspace/tests/workspace-browser.client.spec.tsx` | ☑ |
| AC-4 | `packages/client/ui-workspace/tests/sidebar-refresh.client.spec.tsx`, `packages/client/ui-workspace/tests/workspace-browser.client.spec.tsx` | ☑ |
| AC-5 | `packages/client/ui-workspace/tests/sidebar-refresh.client.spec.tsx` | ☑ |
