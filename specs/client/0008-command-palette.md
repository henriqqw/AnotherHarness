# 0008 — Command palette

| Field | Value |
| --- | --- |
| Status | approved |
| Area | client |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [client/0013 Session tab bar](0013-session-tab-bar.md), `ui-shortcuts`, `ui-commands` |

## Problem

Every action lives in a different place: Sessions in the sidebar search, Workspaces in the tree, tabs in the strip, settings behind a dialog, commands behind `/` in the composer. A keyboard user has to know where each one hides. There is no way to jump to a Session by pasting its id, and no quick open for files in the current Workspace.

## Goals

- One keyboard entry point that finds open tabs, Sessions, Workspaces and registered commands, including Settings.
- Pasting a Session id jumps straight to that Session.
- Files of the current Session's Workspace in the same palette.

## Non-goals

- Replacing the composer's `/` commands; they keep acting on the current Session.
- Full-text search of Session content (the sidebar search keeps that).
- Deep links into individual Settings sections; Settings opens through its own command.
- A second shortcut for files: Mod+P stays the Files panel (`workspace.files`).
- Running Host commands that need arguments from the palette.

## User-visible behavior

- Mod+Shift+P opens the palette (Web: Mod+Alt+Shift+P). Typing filters by fuzzy match; sections are Tabs, Sessions, Workspaces, Commands and Files. Enter or a click runs the row; Esc or the mask closes and returns focus.
- A query starting with `>` lists only commands; one starting with `@` lists only files.
- A pasted Session id that exists ranks first as "Open session …".
- Files come from the current Session's Workspace once the query has two characters; Enter opens the file in the right sidebar's document preview. Without a current Session the section is absent.
- Each command row shows its effective shortcut from the shortcut catalog. A blocked command keeps the palette open and shows the owner's reason.
- Workspace rows start a new Session in that Workspace.

## Acceptance criteria

- **AC-1** — Given the palette, when the user types, then rows from every source are filtered by fuzzy match and grouped by source, and the first row is highlighted.
- **AC-2** — Given a pasted id of a known Session, then the first row opens that Session.
- **AC-3** — Given a command row, then it shows the command's effective shortcut and runs through the shortcut registry's resolve, so blocked commands show their reason instead of running.
- **AC-4** — Given a current Session and a query of at least two characters, then the Files section lists that Session's Workspace files by path, `@` restricts the palette to files, and picking one opens it in the document preview.
- **AC-5** — Given the palette, then it is a modal combobox with a listbox, arrow keys move the highlight, and closing returns focus to where it was.

## Contracts

- `ui-workspace` registers the palette as one `shell.overlay` entry and the shortcut `palette.open`; it owns Session, Workspace and tab navigation already, so no new package is needed.
- `Shortcuts` gains `resolve(id, context)` returning the owner's resolution without running it, so the palette closes before the command runs; the native menu's `invoke` uses it.
- Files reuse the existing `remote.fileReferences.list(sessionId, query)` lookup and `sidebarRight.openResource`, bound only when both services are present.
- No new Host call.

## Design

Pure source builders turn the Session list, Workspaces, tabs and the shortcut catalog into rows `{ key, section, label, detail, keys, action }`. One fuzzy scorer ranks them and caps each section. Commands resolve through `ctx.shortcuts.resolve` and run after the palette closes, with the element that had focus before it opened as the target, so availability rules stay with their owners.

## Risks and mitigations

- **Large Workspaces in quick open.** List lazily with a bounded page and stop at a cap with a "refine the query" row.

## Rollout

Ships as the default after approval.

## Implementation plan

1. `Shortcuts.resolve`.
2. Ranking and sources.
3. Palette overlay, shortcut and files.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-workspace/tests/command-palette.client.spec.tsx` | ☑ |
| AC-2 | `packages/client/ui-workspace/tests/command-palette.client.spec.tsx` | ☑ |
| AC-3 | `packages/client/ui-workspace/tests/command-palette.client.spec.tsx`, `packages/client/shortcuts/tests/registry.client.spec.ts` | ☑ |
| AC-4 | `packages/client/ui-workspace/tests/command-palette.client.spec.tsx` | ☑ |
| AC-5 | `packages/client/ui-workspace/tests/command-palette.client.spec.tsx` | ☑ |
