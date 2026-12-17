---
description: "The right Sidebar's Source Control tab type for the squid web client: the Session workspace's git branch, sync counts, and Merge, Staged and Changes groups, followed live."
kind: "package-reference"
---

# @squidharness/squid-client-ui-sidebar-source-control

English | [中文](README.zh.md)

## Summary

See a Session workspace's git changes the way VS Code's Source Control view shows them: the branch with its upstream counts, then Merge Changes, Staged Changes and Changes, each path with its status letter. The view follows the repository live over [`api-source-control`](../../api/source-control/README.md) and opens a changed file in the Sidebar. It is read-only for now; staging, commits and diffs are later phases of [spec 0006](../../../specs/workspace/0006-source-control-panel.md).

## Table of Contents

- [What it registers](#what-it-registers)
- [The view](#the-view)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="what-it-registers"></a>
## What it registers

- **The type** — `ctx.sidebarRightTabs.register(...)` with kind `source-control`, id `@squidharness/squid-client-ui-sidebar-source-control`, band `builtin`, no patterns, and one guide entry (order 15, after Files) whose glyph is the orange branch artwork.
- **The command** — `workspace.sourceControl` opens or focuses the tab in the focused pane. Desktop defaults to Mod+Shift+G, as in VS Code; Web adds Alt, because browsers keep Mod+Shift+G for find.
- **The body and chip title** — the keyed `sidebar.right.pane.tab` and `sidebar.right.pane.tab.title` seats under that id.

Source files under `src/client/`: `definition.tsx` (the type), `remote.ts` (the follow and refresh calls), `model.ts` (groups, letters and tones), `SourceControlBody.tsx` (what it draws), `SourceControlTitle.tsx` (the chip title), `locales.ts` (what it says), and `index.ts` (the wiring).

-----

<a id="the-view"></a>
## The view

A 38px header shows the branch (or the detached commit, or the unborn branch's name), `↓behind ↑ahead` when an upstream is tracked, the stash count when there are stashes, and Refresh, which also answers the page refresh shortcut. Below it, Merge Changes appears only when there are conflicts, Staged Changes only when something is staged, and Changes always; each group collapses from its header and shows its count. A row shows the file icon, the name in its status colour, the directory, and the letter VS Code uses: `M`, `A`, `D`, `R`, `C`, `T`, `U`, or `!` for a conflict. Its accessible name is "file, status, group". Clicking a row opens the file; a deleted file has nothing to open.

Each state without changes has its own line: no workspace, reading, git missing, not a repository, Git's dubious-ownership refusal, a failed read, and no changes. The view re-reads when the window regains focus.

-----

<a id="model-experience"></a>
## Model Experience

None, as this package draws repository state in the browser and registers nothing model-facing.

#### KV Cache effect

None; snapshots travel over the Remote and assemble no model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Read-only** — no stage, unstage, discard or commit yet; those come with the trust prompt in phase 3 of spec 0006.
- **No diff view** — a row opens the file, not a comparison with `HEAD` or the index.
- **List only** — the tree presentation and its toggle are not drawn yet.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
