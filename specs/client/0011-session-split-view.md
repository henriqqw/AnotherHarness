# 0011 — Session split view

| Field | Value |
| --- | --- |
| Status | approved (owner, 2026-12-16) |
| Area | client |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [client/0013 Session tab bar](0013-session-tab-bar.md), [client/0014 Multi-pane split view](0014-multi-pane-split-view.md), `ui-dockkit` |

## Problem

Comparing two Sessions, or watching one run while working in another, means switching tabs back and forth.

## Goals

- Show two Sessions side by side in the main area, each with its own composer.

## Non-goals

- More than two panes. [client/0014](0014-multi-pane-split-view.md) lifts this limit to four panes and adds drag and drop.
- Splitting side panels.

## User-visible behavior

- The tab context menu gains "Open to the side". The main area splits into two columns with a draggable divider; each column has its own transcript and composer.
- Closing either side returns to one column. The split survives a reload.
- Below 1024px the split is unavailable and shows the focused side only.

## Acceptance criteria

- **AC-1** — Given two open tabs, when the user opens one to the side, then both Sessions render side by side, each retained once.
- **AC-2** — Given a split, then keyboard focus, shortcuts and the active tab follow the focused side.
- **AC-3** — Given a narrow window, then only the focused side renders.
- **AC-4** — Given a reload, then the split and its divider position come back.

## Contracts

- `ui-layout` main slot gains a second keyed main seat; `UiWorkspace` gains a secondary main reference retained with `{ source: 'mainView' }`.

## Design

Reuse `ui-dockkit` for the divider and sizing; the second seat mounts the same Conversation panel with its own Session binding.

## Risks and mitigations

- **Retain cost doubles.** Only the two visible Sessions are retained; tabs stay ids.

## Rollout

Ships as the default after approval.

## Implementation plan

1. Second main seat and retain.
2. Divider and persistence.
3. Focus routing.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-workspace/tests/split-view.client.spec.tsx`, `packages/client/ui-layout/tests/app-frame.client.spec.tsx` | ☑ |
| AC-2 | `packages/client/ui-workspace/tests/split-view.client.spec.tsx`, `packages/client/ui-workspace/tests/shortcuts.client.spec.ts`, `packages/client/ui-layout/tests/app-frame.client.spec.tsx` | ☑ |
| AC-3 | `packages/client/ui-workspace/tests/split-view.client.spec.tsx`, `packages/client/ui-layout/tests/app-frame.client.spec.tsx` | ☑ |
| AC-4 | `packages/client/ui-workspace/tests/split-view.client.spec.tsx` | ☑ |

Implementation notes:

- The second Session is retained with a dedicated `{ source: 'splitView' }` instead of `{ source: 'mainView' }` as the Contracts line says. Two `mainView` retains would make the current-binding selection in `ui-session`, the tab bar's active tab and the document title ambiguous. `ui-session` counts `splitView` as on screen (`isMain`), so a Session finishing in the second seat is not marked unseen. Each visible Session is still retained exactly once.
- `ui-layout` declares the root slot `main.secondary` and reports the split through `ctx.layout` (`mainSplit`, `openMainSplit`, `closeMainSplit`, `focusMainSplit`); `ui-workspace` occupies the seat, draws the divider with `ui-dockkit`'s `dividerSizes`/`clampSizes`, and keeps the split in browser storage (`squid.sessions.split.v1`).
- The second seat shows a compact header (title and close) instead of the full Conversation header; the session header actions band belongs to the main Conversation.
- On a narrow frame the unfocused main Conversation stays mounted but hidden, so returning to it keeps its scroll and composer state.
