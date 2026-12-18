---
description: "The right Sidebar's Source Control tab type for the squid web client: the Session workspace's git branch, sync counts, and Merge, Staged and Changes groups, followed live."
kind: "package-reference"
---

# @squidharness/squid-client-ui-sidebar-source-control

English | [中文](README.zh.md)

## Summary

See a Session workspace's git changes the way VS Code's Source Control view shows them: the branch with its upstream counts, then Merge Changes, Staged Changes and Changes, each path with its status letter. The view follows the repository live over [`api-source-control`](../../api/source-control/README.md), and a row opens its comparison in a Sidebar tab. It stages, discards, commits, switches branches and syncs with the remote, asking for the workspace's trust before the first command the repository could influence; the design is [spec 0006](../../../specs/workspace/0006-source-control-panel.md).

## Table of Contents

- [What it registers](#what-it-registers)
- [The view](#the-view)
- [Actions](#actions)
- [Graph](#graph)
- [The comparison tab](#the-comparison-tab)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="what-it-registers"></a>
## What it registers

- **The type** — `ctx.sidebarRightTabs.register(...)` with kind `source-control`, id `@squidharness/squid-client-ui-sidebar-source-control`, band `builtin`, no patterns, and one guide entry (order 15, after Files) whose glyph is the orange branch artwork.
- **The command** — `workspace.sourceControl` opens or focuses the tab in the focused pane. Desktop defaults to Mod+Shift+G, as in VS Code; Web adds Alt, because browsers keep Mod+Shift+G for find.
- **The body and chip title** — the keyed `sidebar.right.pane.tab` and `sidebar.right.pane.tab.title` seats under that id.
- **The comparison type** — kind `scm-diff`, id `@squidharness/squid-client-ui-sidebar-source-control/diff`, band `builtin`, claiming `squid-resource://scm-diff/session/<session>/<side>/<path>[/<source>]`. Its title is the file name and the side, as VS Code names a comparison: `a.ts (Working Tree)`, `a.ts (Index)`, `a.ts (Merge)`, `a.ts (Commit abc1234)`; a commit's comparison adds the commit after its side, `…/commit/<hash>/<path>[/<source>]`.
- **The commit type** — kind `scm-commit`, id `@squidharness/squid-client-ui-sidebar-source-control/commit`, band `builtin`, claiming `squid-resource://scm-commit/session/<session>/<hash>`; the title is `Commit abc1234`.

Source files under `src/client/`: `definition.tsx` (both types), `remote.ts` (the Host calls), `diff-address.ts` (comparison addresses), `DiffBody.tsx` (the comparison), `DiffSelection.tsx` and `selection.ts` (its block and line actions), `DiffConflicts.tsx` (its conflict actions), `guarded.tsx` (the trust question and failure line they share), `model.ts` (groups, letters, tones, the folder tree and keyboard moves), `ScmTree.tsx` (the rows as an ARIA tree), `view-state.ts` (the list/tree choice and the chip count), `SourceControlBody.tsx` (what it draws and the operations it runs), `CommitBox.tsx` (the commit box and primary button), `generate.ts` (the generated message), `BranchPicker.tsx` (the branch picker), `ScmDialogs.tsx` (the confirmation, trust and publish dialogs), `ScmGraph.tsx` and `graph.ts` (the Graph and its lane layout), `CommitBody.tsx` (the commit tab), `SourceControlTitle.tsx` (the chip title), `locales.ts` (what it says), and `index.ts` (the wiring).

-----

<a id="the-view"></a>
## The view

A 38px header shows the branch (or the detached commit, or the unborn branch's name), `↓behind ↑ahead` when an upstream is tracked, the stash count when there are stashes, the list/tree toggle, and Refresh, which also answers the page refresh shortcut. Below it, Merge Changes appears only when there are conflicts, Staged Changes only when something is staged, and Changes always; each group collapses from its header and shows its count. A row shows the file icon, the name in its status colour, the directory (list mode), a rename's source, and the letter VS Code uses: `M`, `A`, `D`, `R`, `C`, `T`, `U`, or `!` for a conflict, with the status spelled out in its tooltip. Its accessible name is "file, status, group". Clicking a row opens its comparison; the Open File button that appears on hover or keyboard focus opens the file itself, and the context menu adds Open Changes and Copy Path. A submodule has no comparison to open.

Tree mode groups the rows under folders and merges a chain of single-child folders into one row, as VS Code compacts them; the choice is kept in browser storage for every Source Control tab. The rows form one ARIA `tree` with a single tab stop: Up and Down walk the visible rows, Left collapses a group or folder or climbs to it, Right expands, Home and End jump, Enter opens a comparison or toggles a container, and Shift+F10 or the context-menu key opens the row's menu. The chip reads `Source Control · 4` while there are changes.

Each state without changes has its own line: no workspace, reading, git missing, not a repository, Git's dubious-ownership refusal, a failed read, and no changes. The view re-reads when the window regains focus.

-----

<a id="actions"></a>
## Actions

The commit box sits under the header. Its placeholder names the branch, Ctrl/Cmd+Enter commits (the box keeps that key while it has focus), and the draft is kept per repository across tabs and reloads. The primary button reads Commit while there are changes, Publish Branch on a clean branch without an upstream, Sync Changes ↓n ↑m on a clean branch ahead or behind, and a disabled Commit otherwise; its menu adds Commit (Amend), Commit & Push and Commit & Sync. Committing with nothing staged asks whether to stage everything and commit.

The sparkle button in the commit box, **Generate Commit Message**, drafts a message from the staged changes with the model the Session last used, which its tooltip names. The message streams into the box, replacing the draft once the first words arrive; the button turns into **Stop** meanwhile, and nothing commits until the user presses Commit. It is disabled with nothing staged and before the Session's first request. When the staged diff was too large, the box says only part of it was sent.

A file row's inline buttons open the file, discard and stage (Changes), stage (Merge Changes) or unstage (Staged Changes); a group or folder row offers the same over all its files. Space stages or unstages the focused row and Delete discards it. A discard always confirms, and when untracked files are among the paths, the dialog says how many are deleted for good. The branch chip opens a picker that filters branches and tags and creates a branch, from the current commit or another ref, or detaches. The header's overflow menu has Pull, Push, Fetch, Commit All, Undo Last Commit, Stash, Stash (Include Untracked), Pop Latest Stash, Abort while an operation is in progress, and the trust switch.

Every action that runs repository commands asks for trust first in an untrusted workspace, and runs once the user trusts it. One action runs at a time; the sync counts spin while a remote is reached. A failure shows on a line with the follow-up its code calls for: Pull after a rejected push (never force), Open Connectors settings after an authentication failure, Retry when another Git process holds the index, Stash & Switch when a checkout would overwrite local changes, and Publish when there is no upstream. A merge, rebase, cherry-pick or revert in progress shows its own line with Continue and Abort. A folder that is not a repository offers Initialize Repository; missing Git links to its download page.

-----

<a id="graph"></a>
## Graph

Under the groups, a **Graph** section, collapsed until opened, lists the branch's history with its upstream's. Commits only the upstream has come first under **Incoming (n)**; commits only the branch has carry an outgoing mark. Each row draws its lanes from the parent hashes, then the subject, the refs pointing at the commit, the author and a relative date; **Load More** reads the next page. A row opens a commit tab listing the paths the commit changed, each opening a comparison of the first parent with the commit. The section reads again after every action and whenever the branch or its counts change, and never reaches the remote.

-----

<a id="the-comparison-tab"></a>
## The comparison tab

The tab compares the group's two sides: Changes compare the index with the working file, Staged Changes compare `HEAD` with the index, and Merge Changes compare `HEAD` with the working file; a rename's old side is its source path. It draws the review tab's comparison from [`ui-deliverables`](../ui-deliverables/README.md) through the `deliverables.file.diff` slot, side by side by default, with the same highlighting, notes and binary, oversized and failed-read lines. The header holds the path, the side, the inline / side-by-side and wrap toggles, and Open File. The tab reads the comparison again when the repository's status changes, when the window regains focus, and on the page refresh command.

In Changes each hunk header offers **Stage Block** and **Discard Block**, and in Staged Changes **Unstage Block**. The square over a changed line's number picks it, and Shift picks every change from the last pressed line in the same hunk; a bar then offers **Stage Selected Lines**, **Discard Selected Lines** or **Unstage Selected Lines**. Discard asks first, stage and discard ask for trust when the repository has none, and an untracked file offers no action. When the file changed since the comparison was read, the tab says so and reads it again.

A Merge Changes comparison lists each conflict above the hunks, with its lines, its current and incoming sides and **Accept Current**, **Accept Incoming** and **Accept Both**; a choice rewrites that conflict in the working file. Once no markers remain, **Mark as Resolved** stages the file and it leaves Merge Changes. A file one side deleted offers **Keep File** and **Delete File**, and Delete asks first. These actions ask for trust like the others.

-----

<a id="model-experience"></a>
## Model Experience

None, as this package draws repository state in the browser and registers nothing model-facing.

#### KV Cache effect

None; snapshots travel over the Remote and assemble no model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Single selection** — actions apply to one row, folder or group; multi-select is not offered.
- **No three-way merge editor** — conflicts are resolved one region at a time from the comparison; a result pane is a later spec.
- **Generated messages use the last-used model** — a model picked in the composer is used once the Session sends a request with it.
- **Lines are picked with their controls** — a text selection in the comparison does not pick lines, as it does in VS Code's editor.
- **One branch in the Graph** — it shows the current branch and its upstream, not every branch.
- **A comparison can lag an edit** — editing a file that is already modified leaves the status unchanged, so an open comparison shows the edit when the window regains focus or on refresh.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
