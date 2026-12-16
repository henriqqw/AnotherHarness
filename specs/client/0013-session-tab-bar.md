# 0013 — Session tab bar

| Field | Value |
| --- | --- |
| Status | approved |
| Area | client |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [0005 retro terminal identity](0005-retro-terminal-identity.md), [0006 pixel chat and motion](0006-pixel-chat-and-motion.md); owner-approved prototype "retrô terminal" (2026-12-15) |

## Problem

The only way to move between Sessions is the sidebar tree. A user who works on three Sessions at once scrolls the tree, loses their place when the tree regroups, and cannot see at a glance which Session is running, which one waits for them and which one finished while they looked elsewhere.

## Goals

- A strip of open Sessions across the top of the centre column, one tab per Session, in the user's order.
- Status on every tab without opening it: running, waiting for the user, finished unseen.
- Browser-style handling: close, reopen closed, pin, reorder, close others, close to the right, keyboard walk and shortcuts.
- Tabs survive a reload.
- No extra cost per tab: only the active tab holds its Session open.

## Non-goals

- Several Sessions visible side by side (split view; a later spec).
- Tabs for side panels, files or the browser panel.
- Tabs inside the native caption on Windows; the strip lives in the centre column on every platform.
- Synchronizing tabs between devices or windows.

## User-visible behavior

- Opening a Session from the sidebar, search or a new Session puts it in a tab right after the active one, and selects it. A Session that already has a tab keeps its place.
- A tab shows the Workspace initial in a small square, the Session title, and a status glyph: a braille spinner while running, `!` while it waits for an approval or an answer, a red square when it finished and was not seen yet. The active tab carries a red top rule.
- `×` or the middle mouse button closes a tab. Closing the active tab selects its right neighbour, else its left one; closing the last tab starts a new Session.
- The context menu closes the tab, the other tabs or the tabs to the right, pins or unpins it, and copies the Session id.
- Pinned tabs lead the strip, show only the Workspace initial and have no `×`.
- Tabs can be dragged within their pinned or unpinned group.
- `+` at the end of the strip starts a Session in the current Workspace.
- Archiving or deleting a Session removes its tab. Such a tab is not offered by "reopen closed tab".
- Shortcuts (Desktop on Windows and macOS / Linux / Web):
  - Next and previous tab: `Ctrl+Tab`, `Ctrl+Shift+Tab` / `Ctrl+Shift+]`, `Ctrl+Shift+[` / with `Alt` added.
  - Go to tab 1–8, and 9 for the last tab: `Ctrl+1…9` / same / `Ctrl+Alt+1…9`.
  - Close tab: `Ctrl+Shift+W` / same / `Ctrl+Alt+Shift+W`. `Ctrl+W` keeps closing the focused pane or the window.
  - Reopen closed tab: `Ctrl+Shift+T` / same / `Ctrl+Alt+Shift+T`.
  - On macOS `Cmd` replaces `Ctrl`.
- With no open tab, the strip takes no space.

## Acceptance criteria

- **AC-1** — Given open tabs, when a Session opens, then it gets a tab right after the active tab (never before the pinned group) and is selected; a Session that already has a tab keeps its place.
- **AC-2** — Given the active tab, when it closes, then its right neighbour opens, else its left neighbour, else a new Session starts; closing an inactive tab keeps the current Session.
- **AC-3** — Given a reload, then the open, pinned and recently closed tabs come back in order, and malformed stored entries are dropped.
- **AC-4** — Given Session status, then a tab shows waiting before running before finished-unseen, each with a text label for assistive technology, and the active tab never shows finished-unseen.
- **AC-5** — Given a Session archived or deleted here or elsewhere, then its tab is removed and cannot be reopened.
- **AC-6** — Given closed tabs, when the user reopens one, then the most recently closed tab whose Session still exists opens.
- **AC-7** — Given the frame, then `ui-layout` declares a root-scoped single `shell.tabs` slot rendered above the main panels, and an empty slot takes no space.
- **AC-8** — Given several open tabs, then only the active tab's Session is retained by the main view.
- **AC-9** — Given the tab shortcuts, then they cycle, jump, close and reopen tabs, and every Web binding adds `Alt` so the browser's own tab keys are untouched.
- **AC-10** — Given the strip, then it is a named tablist with one selected tab, arrow keys, Home and End move focus between tabs, and Delete closes the focused tab.
- **AC-11** — Given a centre column narrower than 560px, then the strip gives way to one switcher that shows the active tab with its position (`[2/5]`) and opens a menu listing every tab with its status; picking one activates it.

## Contracts

- New root slot `shell.tabs` (`kind: 'single'`, `scope: 'root'`) in `@squidharness/squid-client-ui-layout/client`'s `SlotMap`. `AppFrame` renders it at the top of the centre column and wraps the main panels in their own flex row.
- `UiWorkspace` gains `tabs` (observable `SessionTabsState`), `closeTab`, `closeTabs`, `reopenClosedTab`, `moveTab` and `setTabPinned`.
- New inject contract `SessionTabBarInjected` and props `SessionTabBarProps` in `ui-workspace`'s `contract/slots.ts`.
- New shortcut ids `tab.next`, `tab.previous`, `tab.close`, `tab.reopen`, `tab.goto.1` … `tab.goto.9`.
- New browser storage key `squid.sessions.tabs.v1` holding `{ ids, pinned, closed }` Session ids. Nothing leaves the machine.
- No Host, Session-log or wire change.

## Design

The tab list is a pure module (`ui-workspace/src/client/tabs.ts`): every operation takes a state and returns a new one, so the service, the shortcuts and the tests share one rule set. `UiWorkspaceService` owns the persisted store and changes it at the points where it already changes the main Session: `replaceMain` opens a tab, archive and delete drop it, and the navigation reconcile prunes tabs whose Session is gone once both lists are loaded.

The strip is implemented inside `ui-workspace` rather than a new package, because `ui-workspace` owns navigation and the main-view retain. It reads status from the existing `useSessionStatus` hook, so "finished unseen" reuses `completionUnread` and needs no new store.

The strip sits in the centre column on every platform. Putting it into the Windows caption would mean sharing the native drag region and window controls; the centre column keeps both untouched and needs no app-region change. On macOS the strip pads its start by `--squid-frame-leading-clearance` while the sidebar is collapsed.

## Risks and mitigations

- **Many tabs.** The strip scrolls horizontally; pinned tabs shrink to their glyph.
- **Stale ids after another device archives a Session.** The reconcile prunes them once the lists are loaded; until then tabs whose Session is unknown are not rendered.
- **Shortcut collisions.** `Ctrl+W` stays with the pane close command, and Linux reserves `Tab` chords, so those profiles take other defaults.

## Rollout

Ships as the default. Users who keep a single Session see one tab. No upgrade guide is needed.

## Implementation plan

1. Pure tab list with tests.
2. Service integration, persistence and pruning.
3. `shell.tabs` slot in `ui-layout`.
4. `SessionTabBar`, locales and shortcuts.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-workspace/tests/workspaces-service.client.spec.ts`, `packages/client/ui-workspace/tests/tabs.client.spec.tsx` | ☑ |
| AC-2 | `packages/client/ui-workspace/tests/workspaces-service.client.spec.ts`, `packages/client/ui-workspace/tests/tabs.client.spec.tsx` | ☑ |
| AC-3 | `packages/client/ui-workspace/tests/workspaces-service.client.spec.ts`, `packages/client/ui-workspace/tests/tabs.client.spec.tsx` | ☑ |
| AC-4 | `packages/client/ui-workspace/tests/tabs.client.spec.tsx` | ☑ |
| AC-5 | `packages/client/ui-workspace/tests/workspaces-service.client.spec.ts` | ☑ |
| AC-6 | `packages/client/ui-workspace/tests/workspaces-service.client.spec.ts` | ☑ |
| AC-7 | `packages/client/ui-layout/tests/apply.client.spec.ts` | ☑ |
| AC-8 | `packages/client/ui-workspace/tests/workspaces-service.client.spec.ts` | ☑ |
| AC-9 | `packages/client/ui-workspace/tests/shortcuts.client.spec.ts` | ☑ |
| AC-10 | `packages/client/ui-workspace/tests/tabs.client.spec.tsx` | ☑ |
| AC-11 | `packages/client/ui-workspace/tests/tabs.client.spec.tsx` | ☑ |
