---
description: "Host Remote owner of Source Control: a Session workspace's git repository, followed live with hardened reads, and the stage, commit, branch and remote operations a trusted workspace allows, over the sourceControl namespace."
kind: "package-reference"
---

# @squidharness/squid-api-source-control

English | [中文](README.zh.md)

## Summary

Serves a Session workspace's git repository to Source Control views and runs the actions they offer. `follow` streams the branch, upstream counts and changed paths in Merge, Staged and Changes groups; `refresh` reads at once; `diff` compares one path. Stage, discard, commit, checkout, stash, fetch, pull and push run in a per-repository queue, and only once the user trusts the workspace, since they run the repository's own hooks. Reads use the hardened settings of [`squid-source-control`](../../workspace/source-control/README.md), so they run no repository-chosen command and never reach the network. The design is [spec 0006](../../../specs/workspace/0006-source-control-panel.md).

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

The namespace's read methods, all keyed by the Session:

- `follow()` is a stream of `ScmSnapshot` values. The first is the current state; each later one differs from the one before.
- `refresh()` reads the repository now, wakes every follow of the same workspace, and returns the snapshot.
- `diff({ path, side, origPath? })` returns one row's comparison in the review tab's `WorkspaceFileDiff` shape: `working-tree` compares the index with the working file, `index` compares `HEAD` with the index, and `merge` compares `HEAD` with the working file. A path that is absolute, leaves the repository or names the git directory fails with `gateway/bad-request`.

A snapshot is one of: `repository` (root, head, stash count, groups, truncation, `trusted`, and `operation` when a merge, rebase, cherry-pick or revert is in progress), `not-a-repository`, `dubious-ownership` with Git's message, `git-missing`, or `failed` with the read's error. A follow keeps running after `failed` and recovers on the next change.

The write methods, keyed by the Session as well, wake every follow when they end:

- `trust()` and `revokeTrust()` record or drop the workspace in the trust file. `init()` runs `git init` and needs no trust.
- `stage(paths)`, `unstage(paths)` and `discard(paths)` run one git command per call, paths after `--`. `discard` restores tracked paths and deletes untracked ones.
- `commit({ message, amend? })` sends the message on standard input. `undoLastCommit()` is `reset --soft HEAD~1`.
- `refs()` lists local branches, remote branches and tags, and the remotes. `checkout(input, stash)` switches to a branch, tracks a remote branch, creates one, or detaches; with `stash` it stashes local changes first.
- `fetch()`, `pull()`, `push({ publish? })` and `sync()` are the only commands that reach a remote. `push` never forces; `publish` pushes with `-u`. `sync` pulls, then pushes.
- `stash(includeUntracked)`, `stashPop()`, `abortOperation()` and `continueOperation()` round out the overflow menu.

The Graph's reads ([spec 0007](../../../specs/workspace/0007-source-control-follow-ups.md)) need no trust and reach no remote: `history(skip)` returns one page of the branch's history with its upstream's, which commits are incoming and outgoing, and whether more exist; `commitChanges(hash)` lists a commit's paths against its first parent; and `diff` with side `commit` and the commit's full name compares one of them. An abbreviated or symbolic name fails with `gateway/bad-request`.

`applySelection({ path, origPath?, action, selection })` stages, unstages or discards one block or picked lines of a comparison with `git apply`. Each picked hunk travels with the hunk as shown; when a fresh read differs, or Git refuses the patch, the call fails with `scm/patch-failed` and the view reads the comparison again. Unstage touches only the index and needs no trust; stage and discard need it, as their whole-file forms do. A selection naming no change fails with `gateway/bad-request`.

Merge Changes comparisons get three more calls. `conflicts(path)` lists a working file's conflict regions and needs no trust. `resolveConflict({ path, index, choice, shown })` rewrites one region with Accept Current, Accept Incoming or Accept Both through `ctx.fs`, guarded by the file's version, and fails with `scm/patch-failed` when the file no longer holds the region shown. `markResolved([{ path, remove? }])` refuses a kept file that still holds markers with `scm/markers-remain`, then stages kept paths with `git add` and removes the others with `git rm`. Both writes need trust.

The commit box drafts messages with two more calls. `messageModel()` names the model the Session's last request used, or `unavailable` before its first request or without a model runtime. `generateMessage()` streams `start` (the model, and whether the diff was cut), `text` pieces, then `done`, or one `failed`; it reads the staged changes like `messageInput()`, sends nothing when nothing is staged, stops the model call when the caller aborts, and never stages or commits. It needs no trust, since its reads run no repository-chosen command.

Every write except `init` and the trust pair fails with `scm/untrusted` until the workspace is trusted. Git failures map to `scm/index-locked`, `scm/nothing-to-commit`, `scm/checkout-would-overwrite`, `scm/conflict`, `scm/auth-failed`, `scm/push-rejected`, `scm/no-upstream`, `scm/timeout` or `scm/failed`, with Git's message and any credentials removed from it.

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
| `networkTimeoutMs` | `120000` | Milliseconds a fetch, pull or push may run. |
| `historyPageSize` | `50` | Commits one Graph page lists (10–500). |
| `messageDiffMaxBytes` | `65536` | Most bytes of staged diff a generated commit message is drafted from (at least 4096); the request says when the diff was cut. |
| `trustFile` | unset | Absolute path of the JSON file that records trusted workspaces; unset keeps decisions for the process's lifetime only. The `web-app` bundle sets `~/.squid/source-control-trust.json`. |

The generated [configuration catalog](../../../docs/config-catalog.md) is the exhaustive source for accepted fields and their JSDoc.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`SourceControl` is a `TypertRemoteService` keyed `sourceControl`. Git is resolved once through the `subprocess` service (the macOS developer-tools stub counts as missing) and every command runs without a shell under `timeoutMs` and `outputMaxBytes`.

A follow ([`src/follow.ts`](src/follow.ts)) reads, sends the snapshot, then waits. Four things nudge it: an `fs/observed` write under the workspace root, any `turn/end` Session event, a change among the git directory's direct entries (watched through `ctx.fs.watch`, so `index`, `HEAD`, `FETCH_HEAD` and friends), and `refresh`. Nudges inside `refreshDebounceMs` coalesce into one read; a snapshot equal to the last one is not sent. Nothing runs on a timer, and the reads take no optional locks, so they never touch the index they watch.

Write operations ([`src/index.ts`](src/index.ts)) run with the repository's own configuration, which is why they need trust: hooks, filters and credential helpers apply as they would in a terminal. They keep `GIT_TERMINAL_PROMPT=0`, so a missing credential fails fast. A `RepositoryQueue` per root runs them one at a time; a foreign `index.lock` fails with `scm/index-locked` and is left in place. The trust file stores an opaque key per workspace (`workspace:<id>` from the workspace registry, otherwise a hash of the root), never the path.

`diff` uses the library's `readFileDiff`: repository sides through `git cat-file blob`, and the working side through `ctx.fs` with `lstat` first, so a symbolic link is never followed. Every read keeps `protocol.allow=never`; only `fetch`, `pull`, `push` and `sync`, which the user starts, reach a remote (AC-12).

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

The namespace registers no tool. `generateMessage` sends one request of its own when the user presses Generate Commit Message: a fixed instruction (`MESSAGE_INSTRUCTION`) as the system prompt and one user message holding the staged files and the staged diff, cut to `messageDiffMaxBytes`. It goes to the provider and model of the Session's last request. It is not part of the conversation: it is not written to the Session log and not counted as usage, as session titles are not.

#### KV Cache effect

None on the conversation: the request is separate, carries no Session id, and the conversation's own requests are unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Generated messages are not logged** — a request is not kept in the Session log and does not appear in usage; its cost shows only at the provider.
- **Fetch needs trust** — a fetch runs the repository's configuration (credential helpers, `url.*.insteadOf`), so it waits for trust like the other writes.
- **Edits outside the Host are seen late** — a file changed by another program is picked up at the next nudge: an agent turn's end, a git-directory change, or a `refresh` (the view refreshes when the window regains focus).
- **Symbolic links show no lines** — the working side of a symbolic link is reported as binary instead of the link's target text, so the comparison cannot read a file outside the workspace.
- **Remote-tracking refs are not watched** — a push or fetch from a terminal updates the upstream counts at the next nudge, since only the git directory's direct entries are watched.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
