---
description: "Host Remote owner of Source Control reads: a Session workspace's git repository, read without running repository-chosen commands and followed live over the sourceControl namespace."
kind: "package-reference"
---

# @squidharness/squid-api-source-control

English | [中文](README.zh.md)

## Summary

Serves a Session workspace's git repository to Source Control views. `follow` streams the branch, upstream counts, stash count and changed paths in Merge, Staged and Changes groups, and sends a new snapshot when the repository changes; `refresh` reads it at once; `diff` compares one changed path. Reads use the hardened settings of [`squid-source-control`](../../workspace/source-control/README.md), so no command the repository chose runs and nothing reaches the network. The design is [spec 0006](../../../specs/workspace/0006-source-control-panel.md).

## Table of Contents

- [Use this package](#use-this-package)
- [Configuration](#configuration)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the package as a Loader entry next to [`api-workspace-files`](../workspace-files/README.md), whose `workspaceFileScope` lookup turns the Session id on the wire into the workspace root; the `web-app` bundle does both, and [`ui-sidebar-source-control`](../../client/ui-sidebar-source-control/README.md) is the view. The entry injects `subprocess` and `fs`.

The namespace has three methods, all keyed by the Session:

- `follow()` is a stream of `ScmSnapshot` values. The first is the current state; each later one differs from the one before.
- `refresh()` reads the repository now, wakes every follow of the same workspace, and returns the snapshot.
- `diff({ path, side, origPath? })` returns one row's comparison in the review tab's `WorkspaceFileDiff` shape: `working-tree` compares the index with the working file, `index` compares `HEAD` with the index, and `merge` compares `HEAD` with the working file. A path that is absolute, leaves the repository or names the git directory fails with `gateway/bad-request`.

A snapshot is one of: `repository` (root, head, stash count, groups, truncation), `not-a-repository`, `dubious-ownership` with Git's message, `git-missing`, or `failed` with the read's error. A follow keeps running after `failed` and recovers on the next change.

-----

<a id="configuration"></a>
## Configuration

| Field | Default | Meaning |
|---|---|---|
| `timeoutMs` | `15000` | Milliseconds one git command may run. |
| `outputMaxBytes` | `8388608` | Output cap of one git command; a larger status reads as `failed`. |
| `maxEntries` | `5000` | Most changed paths one snapshot lists; the rest are reported as truncated. |
| `refreshDebounceMs` | `250` | Milliseconds nudges are coalesced before a follow reads again. |
| `untrackedFiles` | `all` | `all` lists each untracked file; `normal` lists an untracked directory once. |
| `diffMaxFileBytes` | `2097152` | Largest file side a comparison reads; a larger side shows the oversized notice. |
| `diffTimeoutMs` | `100` | Milliseconds a line comparison may run before it shows every line as replaced. |

The generated [configuration catalog](../../../docs/config-catalog.md) is the exhaustive source for accepted fields and their JSDoc.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`SourceControl` is a `TypertRemoteService` keyed `sourceControl`. Git is resolved once through the `subprocess` service (the macOS developer-tools stub counts as missing) and every command runs without a shell under `timeoutMs` and `outputMaxBytes`.

A follow ([`src/follow.ts`](src/follow.ts)) reads, sends the snapshot, then waits. Four things nudge it: an `fs/observed` write under the workspace root, any `turn/end` Session event, a change among the git directory's direct entries (watched through `ctx.fs.watch`, so `index`, `HEAD`, `FETCH_HEAD` and friends), and `refresh`. Nudges inside `refreshDebounceMs` coalesce into one read; a snapshot equal to the last one is not sent. Nothing runs on a timer, and the reads take no optional locks, so they never touch the index they watch.

`diff` uses the library's `readFileDiff`: repository sides through `git cat-file blob`, and the working side through `ctx.fs` with `lstat` first, so a symbolic link is never followed. Every command keeps `protocol.allow=never`, and none is a transport command (AC-12).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [source-control](../../workspace/source-control/README.md) — the hardened reader and the status model.
- [ui-sidebar-source-control](../../client/ui-sidebar-source-control/README.md) — the view that follows this namespace.
- [workspace-files](../workspace-files/README.md) — the Session scope lookup.

-----

<a id="model-experience"></a>
## Model Experience

None, as the namespace serves repository state to the browser and registers nothing model-facing.

#### KV Cache effect

None; snapshots travel over the Remote and assemble no model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Reads only** — staging, commits, branches and remotes are later phases of spec 0006.
- **Edits outside the Host are seen late** — a file changed by another program is picked up at the next nudge: an agent turn's end, a git-directory change, or a `refresh` (the view refreshes when the window regains focus).
- **Symbolic links show no lines** — the working side of a symbolic link is reported as binary instead of the link's target text, so the comparison cannot read a file outside the workspace.
- **Remote-tracking refs are not watched** — a push or fetch from a terminal updates the upstream counts at the next nudge, since only the git directory's direct entries are watched.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
