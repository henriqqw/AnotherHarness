# 0014 — Multi-pane split view

| Field | Value |
| --- | --- |
| Status | approved (owner, 2026-12-16) |
| Area | client |
| Owner | henriqqw |
| Created | 2026-12-16 |
| Related | Extends and replaces the two-pane limit of [client/0011 Session split view](0011-session-split-view.md); [client/0013 Session tab bar](0013-session-tab-bar.md); [client/0005 Retro-terminal identity](0005-retro-terminal-identity.md) AC-10; `ui-dockkit` |

## Problem

The split view of client/0011 shows at most two Sessions, and the only way to open one is the tab context menu. Users who watch several agents at once want three or four Conversations side by side, and they expect to drag a Session from the sidebar or the tab bar straight into place.

## Goals

- Show up to four Sessions side by side in the main area, each with its own transcript and composer.
- Drag a Session from a sidebar row or a tab into the main area to add a pane or replace one.
- Keep focus, navigation, the active tab and shortcuts on the pane the user works in.
- Draw the panes and the drop zones in the retro-terminal brand.

## Non-goals

- Vertical or grid splits; panes sit in one row.
- Splitting side panels.
- Keyboard commands that cycle or close panes.

## User-visible behavior

- While a Session is dragged from a sidebar row or a tab, every pane shows a `[ replace ]` zone over its body and, while there is room, a `[ split → ]` strip on its right edge. The zone under the pointer gets a marker outline and a faint fill. Dropping on a strip inserts a pane to the right of that pane; dropping on a zone shows the Session in that pane. A Session already on screen is only focused. The sidebar order never changes from such a drop.
- "Open to the side" in the tab context menu and in the sidebar Session row menu appends a pane on the right.
- Each added pane gets an equal share of the row. Dividers between panes resize their two neighbors, keeping each pane above a minimum share.
- The focused pane carries a 2px marker rule on top. Selecting a Session in the sidebar or a tab shows it in the focused pane; the active tab and the tab shortcuts follow that pane.
- The frame fits one pane per 440px of main width, between two and four; below 1024px there is no split and only the focused pane shows. Panes already shown stay when the window narrows.
- Each extra pane has a header with its bracketed number, the Session title and a close button. Closing the main pane promotes the first other pane.
- The panes, their order, the focused pane and the widths come back after a reload. A two-pane split saved by client/0011 is read once and carried over.

## Acceptance criteria

- **AC-1** — Given open Sessions and a wide frame, when the user opens Sessions to the side, then panes are added up to the frame capacity at equal widths, each visible Session is retained once and each pane binds its own Session; every divider resizes its neighbors by pointer and keyboard within the minimum share.
- **AC-2** — Given a split, when the user focuses a pane by pointer, keyboard or navigation, then navigation opens Sessions in that pane, the active tab and the tab shortcuts follow it, and keyboard focus moves into it, composer first.
- **AC-3** — Given a frame narrower than the split minimum, then no pane can be added, "Open to the side" is disabled, and a split already shown renders only the focused pane without dividers or a rule.
- **AC-4** — Given a reload, then every pane, the focused pane and the widths come back; a two-pane record from client/0011 is read once and removed; a corrupt record reads as one column; saved panes whose Session is gone are dropped.
- **AC-5** — Given a split, when a Session is shown in an existing pane, then that pane changes Session; a Session already on screen is only focused.
- **AC-6** — Given a split, when the user closes a pane, then only that pane closes; closing the main pane promotes the first other pane; the last extra pane closing returns to one column.
- **AC-7** — Given a Session drag from a sidebar row or a tab, then the drop overlay shows a replace zone per pane and an insert strip per pane while below capacity; dropping inserts or replaces as described; drags without a Session and ids this client does not list do nothing; the sidebar does not reorder.
- **AC-8** — Given the tab context menu or the sidebar Session row menu, when the user picks "Open to the side", then the Session opens in a new pane on the right; the entry is disabled at capacity and hidden on archived rows.

## Contracts

- `ui-layout`: `MainSplitInfo` gains `capacity: number` (panes the frame fits, 1 below `MAIN_SPLIT_MIN`). `MAIN_SPLIT_MAX_PANES` (4) and `MAIN_SPLIT_MIN_RATIO` are exported. The main row carries `data-main-row`. The frame draws the focus rule on the primary pane only; the `main.secondary` occupant lays up to `MAIN_SPLIT_MAX_PANES - 1` panes and draws their dividers and focus rule itself. The `ratio` stays the primary pane's share.
- `ui-workspace`: `SessionSplitView` becomes `{ references, focused, sizes }`, where `focused` is a pane index (0 is the main pane, n is `references[n - 1]`) and `sizes` are the extra panes' shares of the secondary region. `UiWorkspace` gains `canOpenToSide`, `openToSide(sessionId, pane?)`, `showInPane`, `focusPane`, `closePane`, `setSplitSizes` and `closeSplit`.
- Browser storage key `squid.sessions.split.v2` holds `{ sessions, focused, ratio, sizes }`; `squid.sessions.split.v1` is read once when v2 is absent, then removed.
- Drag data type `application/x-squid-session` carries a Session id; sidebar rows and tabs set it on drag start.
- New contributions: `shell.overlay` entry `workspace.split-drop`; `session.row.menu` entry `openToSide` (order 350).
- No session-log impact.

## Design

`ui-layout` keeps its binary primary/secondary region so that other main-area occupants are untouched: the primary pane is the main Conversation and the secondary region belongs to the `main.secondary` occupant. `ui-workspace` lays one to three extra panes inside that region and keeps all pane widths as absolute shares: the layout ratio is the first share and `sizes` split the rest. Divider math reuses `ui-dockkit`'s `dividerSizes` and `clampSizes`; the first divider updates the layout ratio and the inner sizes together.

The layout reports which side has focus; the workspace maps the secondary side to the last focused extra pane. Pointer and focus capture on a pane report its index. Capacity comes from the layout (`mainSplitCapacity`), so the workspace never asks the DOM how wide the frame is.

The drop overlay is a `shell.overlay` entry. On a Session `dragenter` anywhere in the document it measures `[data-main-row]`, the primary pane and every `[data-split-pane]` once, then lays fixed-position zones over them; `dragend` and `drop` hide it. The sidebar clears its own insertion marker while the pointer is over a `[data-split-drop]` zone, so a drop there never reorders rows.

Alternatives considered: a recursive dock tree from `ui-dockkit` (more freedom, but a new layout contract for every main-area occupant), and several keyed main seats in `ui-layout` (moves Session knowledge into the layout).

## Risks and mitigations

- **Retain cost grows with panes.** Only visible Sessions are retained; tabs stay ids; capacity caps panes at four.
- **Native drag and drop differs across browsers.** The overlay listens to document `dragenter`/`dragend`/`drop` only and checks `dataTransfer.types`, which every engine exposes during a drag.

## Rollout

Ships as the default after approval. The client/0011 record migrates on first read.

## Implementation plan

1. Layout capacity, exports and the primary-only focus rule.
2. N-pane model, persistence and migration in `ui-workspace`.
3. Pane seat, dividers and focus routing.
4. Drop overlay, drag data on rows and tabs, and the row menu entry.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-workspace/tests/split-view.client.spec.tsx`, `packages/client/ui-layout/tests/columns.client.spec.ts`, `packages/client/ui-layout/tests/layout-store.client.spec.ts` | ☑ |
| AC-2 | `packages/client/ui-workspace/tests/split-view.client.spec.tsx`, `packages/client/ui-workspace/tests/shortcuts.client.spec.ts`, `packages/client/ui-layout/tests/app-frame.client.spec.tsx` | ☑ |
| AC-3 | `packages/client/ui-workspace/tests/split-view.client.spec.tsx`, `packages/client/ui-layout/tests/service.client.spec.ts` | ☑ |
| AC-4 | `packages/client/ui-workspace/tests/split-view.client.spec.tsx` | ☑ |
| AC-5 | `packages/client/ui-workspace/tests/split-view.client.spec.tsx` | ☑ |
| AC-6 | `packages/client/ui-workspace/tests/split-view.client.spec.tsx` | ☑ |
| AC-7 | `packages/client/ui-workspace/tests/split-view.client.spec.tsx`, `packages/client/ui-workspace/tests/rows.client.spec.tsx`, `packages/client/ui-workspace/tests/workspace-browser.client.spec.tsx` | ☑ |
| AC-8 | `packages/client/ui-workspace/tests/split-view.client.spec.tsx`, `packages/client/ui-workspace/tests/apply.client.spec.ts` | ☑ |

The brand styling is checked by the client/0005 AC-10 style scan in `packages/client/ui-theme/tests/client-style-scan.client.spec.ts`, whose accent allowlist names the focused pane rule and the hot drop zone.
