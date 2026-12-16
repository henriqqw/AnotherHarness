# 0002 — Explorer-style workspace directory dialog

| Field | Value |
| --- | --- |
| Status | implemented |
| Area | workspace (host directory-picker, directory-picker-browse; api workspace-controller; client ui-directory-picker-browse, ui-workspace) |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [spec workspace/0001](0001-edit-workspace-files.md), [privacy spec 0002](../privacy/0002-user-data-privacy-by-default.md) |

## Problem

The in-app **Select Workspace Directory** dialog always opens at the Host account's home directory. When the Host runs inside WSL that is the Linux home, while projects often live on a Windows drive. The dialog shows one Miller level at a time with no way to jump to another drive, WSL distribution, or mounted volume, no Back, Forward, or Up control, and no history. Typing a path is the only way across roots, and its entry point (a click on the empty crumb bar) reads as a filter box.

## Goals

- A places sidebar listing every root the Host can reach: drives, WSL distributions, mounted volumes, home with Desktop, Documents, and Downloads, and recent workspaces.
- An editable path bar: clickable breadcrumbs plus a field that accepts Windows, POSIX, `\\wsl.localhost\<distro>\…`, `\\wsl$\<distro>\…`, and `/mnt/<letter>/…` paths, translated by the Host.
- Back, Forward, and Up with per-dialog history; single click selects, double click enters, Open picks.
- Keyboard: arrows move, Enter enters, Backspace goes up, typing filters.
- Keep the filter, Show hidden files, New folder, the truncation note, and the slow-scan indicator.
- Root discovery stays on the machine, is bounded by timeouts, and never starts a stopped WSL distribution.

## Non-goals

- Reaching other WSL distributions from inside one: WSL does not expose them there, so the dialog says so.
- Volume labels, free space, network browsing (`\\server` enumeration), or mounting.
- Windows known folders from inside WSL; the Windows drives reach them.
- Persisting history or the last location across page reloads.
- Rename, delete, multi-select, recursive search; the native OS chooser backend.

## User-visible behavior

**Layout.** Title; a toolbar with Back, Forward, Up, the path bar, and a filter field; a places sidebar on the left and the folder list on the right; the footer with New folder, Show hidden files, Cancel, and Open. The dialog grows to 820×540 (clamped to the viewport); below 560 px of width the sidebar hides and the path bar remains the way across roots.

**Opening location.** The folder the dialog showed when it last closed in this page; else the parent of the most recently updated workspace; else the Host home. If that folder cannot be listed, the dialog opens at home without an error.

**Places sidebar.** Groups appear only when non-empty, in this order:

- **Places** — Home, then Desktop, Documents, and Downloads when they exist.
- **Locations** — Windows Host: every drive letter; network drives are marked and never probed. WSL Host: the Windows drives mounted in the distribution (`C:` → `/mnt/c`). macOS: the file system root and each volume under `/Volumes`. Linux: the file system root and the mounts under `/media/<user>`, `/run/media/<user>`, and `/mnt`.
- **WSL** — Windows Host: each distribution as `\\wsl.localhost\<name>`, the default first; a stopped one shows "Stopped" and starts only when clicked. Docker Desktop's utility distributions are hidden, as in terminal profiles. WSL Host: the current distribution (root `/`) with the note "Other WSL distributions can't be reached from inside WSL."
- **Recent** — the five most recently updated workspaces, by title.

A row's tooltip shows its path; the row of the folder on screen is highlighted. A row known to be unreachable is dimmed with "Unavailable" and retries on click. A click whose listing times out or is refused keeps the current folder, shows the error, and marks the row unavailable until a later listing of it succeeds.

**Path bar.** Breadcrumbs as today (the home subtree collapses into Home); clicking a crumb opens it. Clicking the empty part of the bar or the pencil, or pressing Ctrl+L (Cmd+L), turns the bar into a field holding the current path, fully selected. Enter opens the typed path; success closes the field, failure keeps it open with the error. Escape or leaving the dialog restores the breadcrumbs. The typed path no longer moves the list while typing. The Host translates:

| Typed | Windows Host | WSL Host (distribution `D`) | macOS / Linux Host |
| --- | --- | --- | --- |
| `C:\x`, `C:/x` | `C:\x` | `/mnt/c/x` (automount root) | refused: Windows path |
| `\\wsl.localhost\D\x`, `\\wsl$\D\x` | as typed | `/x` | refused: Windows path |
| `\\wsl.localhost\E\x` | as typed | refused: other distribution | refused: Windows path |
| `/mnt/c/x` | `C:\x` | as typed | as typed |
| other `/x` | `\\wsl.localhost\<default>\x`; refused without WSL | as typed | as typed |
| `\\server\share\x` | as typed | refused: Windows path | refused: Windows path |

**Navigation.** Back and Forward walk the history; Up opens the parent and selects the folder it came from. Every successful navigation pushes history and clears Forward; a failed one changes nothing except the error. Buttons disable when they have nowhere to go; history starts empty on each open.

**Folder list.** Child folders, name-sorted; hidden ones only with Show hidden files or a dot-led filter. Single click selects, double click enters. Empty folders and filters with no match say so.

**Keyboard.** List focused: Up/Down move the selection (the first press selects the first row), Home/End jump, Enter enters, Ctrl+Enter (Cmd+Enter) picks like Open, Backspace goes up (a held key does not repeat it), Alt+Left/Right go back/forward, Alt+Up goes up, a printable character moves focus to the filter and types it, Escape clears a non-empty filter (else closes the dialog). Filter focused: typing edits it, Up/Down move the list selection, Enter enters, Ctrl+Enter picks, Escape clears it and returns to the list. The list takes focus on open.

**Filter.** Case-insensitive substring match (today: prefix); the first match becomes the selection; navigating clears it.

**Footer.** New folder creates in the current folder and selects the result. Show hidden files as today. Open picks the selection, else the current folder.

**Errors.** Localized: "{path} didn't respond. Check that it's connected and try again.", "Other WSL distributions can't be reached from inside WSL.", "This Host can't open Windows paths.", "This Host has no WSL distribution for POSIX paths." Other failures keep today's Host message.

## Acceptance criteria

- **AC-1** — Given a Windows Host with fixed, not-ready removable, and network drives, known folders, and WSL distributions (one default running, one stopped, one Docker utility), when places are requested, then drives are listed (fixed `ready`, not-ready `unavailable`, network `unchecked` and never probed), known folders appear, distributions appear default first with the stopped one `stopped` and Docker's hidden, and no distribution path is touched.
- **AC-2** — Given a Linux Host inside WSL whose `/proc/mounts` holds drvfs mounts, when places are requested, then home and existing XDG folders, the current distribution at `/`, and each mounted Windows drive appear, the host kind is `wsl`, and no other distribution appears.
- **AC-3** — Given a macOS Host, when places are requested, then `/`, home folders, and each `/Volumes` entry appear, except the entry linking to `/`.
- **AC-4** — Given a Linux Host outside WSL, when places are requested, then `/`, home and XDG folders, and the entries under `/media/<user>`, `/run/media/<user>`, and `/mnt` appear.
- **AC-5** — Given a discovery command or drive probe that never answers, when places are requested, then the call returns within `probeTimeoutMs` with that drive `unavailable` or the WSL group omitted; with `discoverPlaces: false` only home is returned and no command or probe runs.
- **AC-6** — Given each Host kind, when `list` receives a form from the translation table, then it lists the translated path or refuses with `directory-unreachable` and the matching reason.
- **AC-7** — Given a listing that never settles, when `list` runs, then it rejects with `directory-unreachable` reason `timeout` after `listTimeoutMs`, answered on the wire as `directory-picker/unreachable` with `{ path, reason }`.
- **AC-8** — Given the Remote `directoryPicker.places`, when called on a browse backend it answers the places, on a native backend `directory-picker/unavailable`, and on abort `gateway/cancelled`.
- **AC-9** — Given places and workspaces, when the dialog opens, then the sidebar groups, the five recent workspaces, the current-location highlight, the status captions, and the WSL note render, and clicking a row opens its path.
- **AC-10** — Given a place whose listing times out or is refused, when clicked, then the current folder stays, the localized error shows, and the row becomes unavailable until a later listing of it succeeds.
- **AC-11** — Given the path bar, when a crumb is clicked it opens; when Ctrl+L or the edit zone opens the field, then it holds the current path selected, Enter jumps (closing on success, staying with the error on failure), and Escape restores the crumbs.
- **AC-12** — Given navigations A→B→C, when Back, Back, Forward, then D from B, then the dialog shows B, A, B, D with Forward cleared; Up opens the parent and selects the child it left; Alt+Left/Right/Up do the same; buttons disable at the ends.
- **AC-13** — Given the folder list, single click selects, double click enters, Open picks the selection else the current folder, and Ctrl+Enter picks like Open.
- **AC-14** — Given list or filter focus, the keyboard bindings above hold, including Backspace not repeating on a held key and a printable key moving into the filter.
- **AC-15** — Given a filter, the list narrows by case-insensitive substring, the first match is selected, a dot-led filter reveals matching hidden folders, no match says so, and navigating clears it.
- **AC-16** — Show hidden files, New folder (in the current folder, selecting the result), the truncation note, and the slow-scan indicator behave as described.
- **AC-17** — Given the opening rules, the first open lands at the parent of the most recently updated workspace (else home), a reopen lands where the dialog closed, and an unlistable remembered folder falls back to home.

## Contracts

- `@squidharness/squid-host-directory-picker`: `DirectoryPlace { kind, name, path, status }` with `kind` in `home | desktop | documents | downloads | root | drive | network-drive | volume | wsl-distribution` and `status` in `ready | unchecked | unavailable | stopped`; `DirectoryPlaces { host: 'windows' | 'wsl' | 'macos' | 'linux'; places }`; new required `DirectoryPickerBrowseCapability.places(signal?)`; `list` accepts the translated forms; error code `directory-unreachable` with `reason` in `timeout | other-distribution | windows-path | posix-path`.
- Remote `directoryPicker`: new verb `places`; new wire code `directory-picker/unreachable` with details `{ path, reason }`.
- Client: `ctx.uiWorkspace.listPlaces(signal?)`; the browse flow reads `useWorkspaces` for recents.
- Config of `squid-host-directory-picker-browse`: `discoverPlaces` (boolean, default `true`), `probeTimeoutMs` (natural, ≥ 100, default 3000), `listTimeoutMs` (natural, ≥ 1000, default 15000).
- Session log, model-visible input, and persistence: none. No network activity: discovery uses in-process Win32 calls, `wsl.exe` list commands, and local file reads.

## Design

Host (`directory-picker-browse`): `host-environment.ts` detects Windows, WSL (`WSL_DISTRO_NAME`, else `/proc/version` containing `microsoft`), macOS, or Linux from injected facts; `wsl.ts` parses `wsl.exe -l -q`, `-l --running -q`, `-l -v` (default marker `*`), `/proc/mounts` drvfs entries (`drvfs`, or `9p`/`virtiofs` with `aname=drvfs`), and the `/etc/wsl.conf` automount root; `host-path.ts` is the pure translation table, run before the existing fully-qualified fence; `places.ts` runs per-Host discovery, each step raced against `probeTimeoutMs` and degrading to fewer places; `win32-places.ts` lazily loads koffi (already a packaged dependency) for `GetLogicalDrives`, `GetDriveTypeW`, and `SHGetKnownFolderPath`; local drives are probed with `stat`, network drives and distribution file systems are never touched. `list` races its scan against `listTimeoutMs`.

Client: `DirectoryBrowser` becomes a toolbar (history buttons, path bar, filter field), a places sidebar, a folder list (listbox with `aria-activedescendant`), and the existing footer and create dialog. The Miller columns, two-pane landing, and draft-following preview are removed.

Alternatives considered: PowerShell or `wmic` for drives (slow start, `wmic` removed, the repo dropped its PowerShell picker tier); probing `A:`–`Z:` with `stat` (touches network drives); listing `\\wsl.localhost\` (the server root returns ENOENT; listing each distribution starts stopped ones); keeping the Miller columns (they conflict with double-click-to-enter and one history).

Decisions for approval, already reflected above: Enter enters and Ctrl/Cmd+Enter picks; the opening location rule; Docker utility distributions hidden; substring filter; POSIX paths on a Windows Host open in the default distribution; the typed path no longer moves the list.

## Risks and mitigations

- A wedged `wsl.exe` or stalled drive → bounded by `probeTimeoutMs`; the child is killed and the place degrades.
- A disconnected network drive or stale mount → never probed during discovery; a click is bounded by `listTimeoutMs`.
- Starting a distribution on click takes seconds → the slow-scan indicator shows.
- Machine-specific places in web goldens → the web scenario sets `discoverPlaces: false`.

## Rollout

No flag; config fields have defaults. The seam is pre-stable and every consumer changes here, so no upgrade guide. READMEs (en/zh) and the config catalog are updated.

## Implementation plan

1. Seam types, error code, Remote verb, wire code (AC-7, AC-8).
2. Host translation, WSL parsers, discovery, koffi bindings, list timeout (AC-1–AC-7).
3. `ui-workspace` `listPlaces`; dialog rewrite and i18n (AC-9–AC-17).
4. Web scenario and golden, docs, catalogs, gates.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/host/directory-picker-browse/tests/places.spec.ts` | ☑ |
| AC-2 | `places.spec.ts`, `wsl.spec.ts` | ☑ |
| AC-3 | `places.spec.ts` | ☑ |
| AC-4 | `places.spec.ts` | ☑ |
| AC-5 | `places.spec.ts` | ☑ |
| AC-6 | `host-path.spec.ts`, `service.spec.ts` | ☑ |
| AC-7 | `service.spec.ts`, `packages/api/workspace-controller/tests/directory-picker.host.spec.ts` | ☑ |
| AC-8 | `directory-picker.host.spec.ts` | ☑ |
| AC-9 – AC-17 | `packages/client/ui-directory-picker-browse/tests/directory-browser.client.spec.tsx`, `client-flow.client.spec.tsx`, `apps/web/tests/workspace-management.e2e.ts` | ☑ |
