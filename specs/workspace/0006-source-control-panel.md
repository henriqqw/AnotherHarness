# 0006 — Source Control panel

| Field | Value |
| --- | --- |
| Status | approved |
| Area | workspace, api, client |
| Owner | henriqqw |
| Created | 2026-12-17 |
| Related | [workspace/0001 edit workspace files](0001-edit-workspace-files.md) (lifts its "integrated source control" non-goal), [workspace/0005 git branch chip](0005-workspace-git-branch.md) (the sandboxed `git status` design it deferred), [client/0015 GitHub connector](../client/0015-github-connector.md), [privacy/0002](../privacy/0002-user-data-privacy-by-default.md) |

## Problem

A user who works with the agent in a repository has to leave SQUID, or type `git` in a terminal tab, to see what is staged, write a commit, switch branches or push. The Files tab shows a flat list of changed files, but it merges staged and unstaged edits into one letter, hides renames, and offers no action. The Review tab shows per-turn agent diffs, not the repository's state against `HEAD`. The agent can commit through its shell tool, but the user has no place to review and commit by hand.

There is also a security gap. `workspace-changes` runs `git status` for the Files tab ([status.ts:77](../../packages/deliverables/workspace-changes/src/status.ts)) through a runner that sets `GIT_CONFIG_COUNT=0` but leaves repository configuration active. Git documents that `core.fsmonitor` may hold "the pathname of the fsmonitor hook command", so opening the Files tab on an untrusted clone can run a command chosen by that clone. Spec 0005 deferred dirty state for exactly this reason; the hardened runner it waited for already exists in `skill-catalog` ([git.ts:45](../../packages/skill/skill-catalog/src/git.ts)) but is private to that package.

## Goals

- A **Source Control** tab in the right sidebar that follows VS Code's Source Control view: commit message box, a primary action button, and **Merge Changes**, **Staged Changes** and **Changes** groups.
- Stage, unstage and discard files; commit, amend; switch, create and publish branches; fetch, pull, push and sync; all from the panel.
- Open any change as a diff in a sidebar tab (Changes: index against working file; Staged Changes: `HEAD` against index), reusing the existing diff viewer.
- Live state: the panel follows edits by the user, by the agent and by `git` run elsewhere within a second, without polling the network.
- One hardened git runner shared by every read of repository state, so no read runs repository-chosen commands.
- A per-workspace trust decision before any operation that runs repository-chosen commands (hooks, filters).

## Non-goals

- Automatic fetch. AGENTS.md forbids background network probes; every network operation starts from a user click.
- Interactive authentication (an askpass bridge). HTTPS uses the user's credential helper or the GitHub connector's `gh auth setup-git`; SSH uses the user's agent. A failure links to Settings → Connectors.
- A three-way merge editor, rebase UI, cherry-pick and revert from the graph, blame, the Timeline view, worktree management, multiple repositories per Session, and other SCM providers.
- Partial (hunk or line) staging in the first three phases; it is phase 4.
- Changing how the agent runs git through its shell tool.

## User-visible behavior

### Placement and entry points

- The right sidebar guide lists **Source Control** after Files (order 15), with a guide artwork and the description "Review, stage and commit changes".
- **Ctrl+Shift+G** (Cmd+Shift+G on macOS) opens or focuses the tab; the command palette lists it as **Source Control: Open**. No existing binding uses the chord.
- The tab chip reads **Source Control**, followed by the number of changed files when it is not zero (`Source Control · 4`). The tab contract has no badge field, so the count rides the title slot.
- The Files tab's changes toggle keeps its list and gains **Open in Source Control**; its letters come from the new status service, so both tabs agree.

### Layout (one tab body, stacked sections)

```
┌───────────────────────────────────────────────────────────────┐
│ SOURCE CONTROL     ⎇ main   ↓1 ↑2              ⟳  ☰/🌲  ⋯    │  header, 38px
├───────────────────────────────────────────────────────────────┤
│ ┌───────────────────────────────────────────────────────────┐ │
│ │ Message (Ctrl+Enter to commit on "main")                  │ │  commit box, grows to 6 lines
│ └───────────────────────────────────────────────────────────┘ │
│ [ ✓ Commit                                           │  ▾ ]  │  primary action + menu
├───────────────────────────────────────────────────────────────┤
│ ▾ Merge Changes                                           1  │  only while conflicted
│     ⚠ src/app.ts  src                                   ! C  │
│ ▾ Staged Changes                                   −  ↶   2  │
│     TS page-loading.spec.ts  tests                        M  │
│     PG ~~faqs.jade~~  views                               D  │
│ ▾ Changes                                       +  ↶  ↗   3  │
│     MD README.md                                          U  │
│     TS index.js  routes                    📄 ↶ +         M  │  row actions on hover/focus
│     TS api.ts  src/test  ← src/api.ts                     R  │
└───────────────────────────────────────────────────────────────┘
```

- **Header**: title; branch chip (`⎇ main`, `⎇ 3f2a9c1` when detached), which opens the branch picker; sync counts `↓behind ↑ahead` against the upstream, absent without one; Refresh; List/Tree toggle; overflow menu (Pull, Push, Fetch, Commit All, Undo Last Commit, Stash, Pop Latest Stash, Abort Merge when merging).
- **Commit box**: placeholder names the branch. Ctrl/Cmd+Enter commits. It keeps its draft per workspace across tab switches and reloads (browser storage, like the Session draft). Disabled with a reason when the workspace is untrusted, while an operation runs, or when the head is unborn and nothing is staged.
- **Primary action button**: the label follows VS Code's rules as one state machine: **Commit** when there is anything to commit; **Publish Branch** when the branch has no upstream and nothing to commit; **Sync Changes ↓n ↑m** when the branch is behind or ahead and nothing to commit; disabled **Commit** otherwise. Its menu offers Commit, Commit (Amend), Commit & Push, Commit & Sync.
- **Groups**: a disclosure row with title, group actions on hover (Stage All / Unstage All / Discard All / Open All Changes) and a count. Empty groups are hidden; with no changes at all the body shows "No changes" under the commit box.
- **Rows**: file-type icon, file name, dimmed folder path, status letter at the right edge in the state colour. Letters and tones reuse the Files tab's (`--dsw-alias-state-*`): M modified (warn), A added and U untracked (success), D deleted (error, name struck through), R renamed (shows `← old/path`), C conflicted (error), T type changed. Hover and keyboard focus reveal Open File, Discard (↶) and Stage (+) or Unstage (−). Clicking a row opens its diff; the context menu repeats the actions and adds Copy Path and Reveal in Files.
- **Tree view** groups rows under folders; folder rows carry the same group actions for their subtree.

### Diffs

Clicking a row opens a sidebar tab at `squid-resource://scm-diff/<side>/<path>` rendered by the existing `FileDiff` viewer (unified or split, line numbers, syntax highlight). The chip names the file and the side: `index.js (Working Tree)` or `index.js (Index)`. A new untracked file shows all lines added; a deleted file all lines removed; a binary or oversized file shows the existing binary/oversized notice. The diff tab toolbar has Open File (opens the editor from spec 0001), Previous/Next Change and Stage/Unstage File. It follows the live state: when the file changes, the diff re-reads.

### Branch picker

A popup over the panel with a filter field: **Create new branch…**, **Create new branch from…**, **Checkout detached…**, then local branches with their short commit, then remote branches (`origin/main — Remote branch at d5183bf`), then tags. Picking a remote branch creates a local tracking branch. A switch that Git refuses because local changes would be overwritten shows Git's message and offers Stash & Switch.

### Network operations

Pull, Push, Fetch and Sync show progress in the header (a spinner on the sync counts) and lock the panel's other mutating actions. Push without an upstream publishes the branch (`push -u <remote> <branch>`, remote picked when more than one). A rejected non-fast-forward push says the remote has new commits and offers Pull; the panel never offers force push. An authentication failure says so and links to Settings → Connectors.

### Trust

The first time a workspace needs an operation that can run repository commands (stage, discard, commit, checkout, pull, merge abort), the panel asks once: "Commits and other actions in *<workspace name>* can run commands defined by the repository (Git hooks and filters). Trust this repository?" with **Trust** and **Cancel**. The choice is kept per workspace and shown in the overflow menu (**Repository trusted** / **Trust repository…**, revocable). Until trusted, the panel is read-only: status, diffs, branches and history still work, because reads never run repository commands.

### States and errors

| State | What the panel shows |
| --- | --- |
| Git not installed | Empty state, "Git was not found", link to git-scm.com/downloads (opens on click), **Check again** |
| Folder is not a repository | "This folder is not a Git repository" and **Initialize Repository** (runs `git init`, trust not required) |
| Repository owned by another user | Git's dubious-ownership refusal, with the `git config --global --add safe.directory <path>` command to copy; SQUID never runs it |
| Detached head | Chip shows the short commit; the commit box warns "You are not on a branch" |
| Merge, rebase, cherry-pick or revert in progress | A banner naming the operation, the Merge Changes group, and **Abort** (and **Continue** for rebase and cherry-pick once no conflict is left) |
| Another git process holds the index lock | "Another Git process is running in this repository" with **Retry**; nothing is deleted |
| Status larger than the entry cap | The first entries and "Showing first N of more changes" |

### Accessibility

The groups are a `tree` with `treeitem` rows; Up/Down moves, Left/Right collapses and expands, Enter opens the diff, Space toggles stage, Delete discards (with the confirmation). Each row's accessible name is "<file>, <status>, <group>". Status letters have a text tooltip. All copy is locale-owned (`zh` source, `en` complete).

## Acceptance criteria

- **AC-1** — Given a repository whose `.git/config` sets `core.fsmonitor` to a script, `diff.external` to a script, and a `filter.<driver>.clean` bound through `.gitattributes`, when the panel reads status and opens a diff, then none of the scripts runs (each writes a marker file in the fixture; the markers are absent).
- **AC-2** — Given the Files tab, when it reads git decorations, then it uses the same hardened status reader as AC-1.
- **AC-3** — Given `git status --porcelain=v2 -z --branch --show-stash` output with ordinary, renamed, unmerged, untracked and submodule entries, when parsed, then every entry lands in the right groups (a file staged and edited again appears in both Staged Changes and Changes), renames carry their original path, and branch, upstream, ahead/behind and stash count are read from the headers; unknown headers are ignored as Git documents.
- **AC-4** — Given a followed repository, when a file is saved by the user, written by the agent, or staged by `git` in a terminal, then a new snapshot arrives within 1 second, and an unchanged status publishes nothing.
- **AC-5** — Given an untrusted workspace, when the user stages, discards, commits or checks out, then the Host refuses with `scm/untrusted` and the panel asks for trust; after **Trust**, the action runs.
- **AC-6** — Given selected rows, when the user stages, unstages or discards them, then the Host runs one git command for the whole selection with paths after `--`, and a path outside the repository is refused with `gateway/bad-request`.
- **AC-7** — Given a discard that includes untracked files, when the user confirms, then the dialog names how many files will be deleted and that it cannot be undone; Cancel changes nothing.
- **AC-8** — Given a message and staged changes, when the user presses Ctrl/Cmd+Enter in the commit box, then the Host commits with the message on standard input, the box clears, and the staged group empties; with nothing staged and changes present, the panel asks whether to stage all and commit.
- **AC-9** — Given each of: changes, no changes and no upstream, no changes and ahead/behind, nothing at all, then the primary button reads Commit, Publish Branch, Sync Changes ↓n ↑m, or disabled Commit.
- **AC-10** — Given a push rejected as non-fast-forward, when it fails, then the panel shows `scm/push-rejected` with Pull offered and no force option; given an authentication failure, then it shows `scm/auth-failed` linking to Settings → Connectors.
- **AC-11** — Given a row, when it is opened, then a diff tab shows index against working file for Changes and `HEAD` against index for Staged Changes, untracked as all-added, and binary or oversized files as the existing notices.
- **AC-12** — Given the panel, when it is mounted with the network disconnected and left open, then no git network command runs until the user clicks Pull, Push, Fetch, Sync or Publish.
- **AC-13** — Given two mutating actions on the same repository, when the second starts before the first ends, then it waits for the first; a foreign `index.lock` produces `scm/index-locked` and the lock file is untouched.
- **AC-14** — Given the panel, then every visible string and accessible name comes from the locale dictionaries, the rows are reachable and operable by keyboard as described, and Ctrl/Cmd+Shift+G opens the tab.

## Contracts

### Host service (capability seam)

New package `@squidharness/squid-source-control` at `packages/workspace/source-control`, providing `ctx.sourceControl`:

- `follow(root, signal): AsyncIterable<ScmSnapshot | ScmUnavailable>`
- `diff(root, request: ScmDiffRequest, signal): WorkspaceFileDiff` (the `workspace-changes` type, reused)
- `stage | unstage | discard(root, paths)`, `commit(root, { message, amend })`, `branches(root)`, `checkout(root, ref)`, `createBranch(root, { name, from? })`, `fetch | pull | push(root, options)`, `stash(root, { includeUntracked })`, `stashPop(root)`, `abortOperation(root)`, `init(root)`
- `trust(workspaceId)`, `revokeTrust(workspaceId)`, `isTrusted(workspaceId)`
- `readStatus(root, signal)` — the hardened reader; phase 1 ships it as the exported functions `readStatusRecords` and `readRepositoryStatus`, which `workspace-changes` uses (AC-2).

Wire types (browser-safe `./types` export):

```ts
type ScmHead =
  | { kind: 'branch'; name: string; upstream?: string; ahead?: number; behind?: number }
  | { kind: 'detached'; commit: string }
  | { kind: 'unborn'; name: string }
type ScmStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'type-changed' | 'untracked' | 'conflicted'
interface ScmEntry { path: string; origPath?: string; status: ScmStatus; conflict?: 'DD' | 'AU' | 'UD' | 'UA' | 'DU' | 'AA' | 'UU'; submodule?: true }
interface ScmSnapshot {
  kind: 'repository'; root: string; head: ScmHead; trusted: boolean
  operation?: 'merge' | 'rebase' | 'cherry-pick' | 'revert'; stashCount: number
  groups: { merge: ScmEntry[]; index: ScmEntry[]; workingTree: ScmEntry[] }
  truncated: boolean; busy: boolean
}
type ScmUnavailable = { kind: 'git-missing' } | { kind: 'not-a-repository' } | { kind: 'dubious-ownership'; root: string }
interface ScmDiffRequest { path: string; side: 'index' | 'working-tree'; origPath?: string }
```

Untracked files belong to `workingTree` with status `untracked`, as VS Code lists them under Changes.

Phase 2a note: the reads have one consumer, the Remote, so they live in `packages/api/source-control` over the library's `readStatusRecords` and `groupRecords`; no `ctx.sourceControl` service exists yet. Phase 3 decides whether the operations get a service of their own. The phase 2a wire snapshot is `ScmRepositoryStatus | ScmUnavailable | { kind: 'git-missing' } | { kind: 'failed'; message }`; `trusted`, `operation` and `busy` arrive with the phases that need them, and a failed read is a snapshot the follow recovers from, not a stream error.

Phases 3–4 note: the operations also live in the BFF, over the library's argument builders, `RepositoryQueue`, `runOperation` and `TrustStore`; there is still no `ctx.sourceControl` service, since the Remote is the only caller. The snapshot gained `trusted` and `operation`. `busy` is not on the wire: the view knows which of its own actions is running, and the queue serializes actions from other views. Branch creation is a `checkout` input (`{ kind: 'create', name, from? }`) rather than its own method, `refs()` replaces `branches()`, and `continueOperation`, `undoLastCommit` and `sync` were added. The trust key is `workspace:<id>` when the workspace registry knows the root, otherwise a hash of the root. `fetch` needs trust like the other operations, because it runs the repository's credential helpers and URL rewrites. `trustFile` has no default in the entry; the `web-app` bundle sets it in the SQUID home, and without it decisions last for the process.

### Remote (BFF)

New package `@squidharness/squid-api-source-control`, namespace `sourceControl`. Every method takes the wire `sessionId` and resolves the root on the Host the way `workspaceFileScope` does; the client never sends a path root. `follow` is `@Remote({ mode: 'stream' })`; the others are plain `@Remote`. Phase 2a ships `follow` and `refresh` (an immediate read that also wakes every follow of the same root); the BFF requires `workspace-files` for the `workspaceFileScope` lookup. Mounted in `squid-api-remotes`; no forwarded event is needed because state rides the stream.

Error codes (`RemoteErrorDetailsMap`): `scm/git-missing`, `scm/not-a-repository`, `scm/dubious-ownership`, `scm/untrusted`, `scm/index-locked`, `scm/nothing-to-commit`, `scm/auth-failed`, `scm/push-rejected`, `scm/checkout-would-overwrite`, `scm/conflict`, `scm/timeout`, `scm/failed` (Git's stderr, trimmed and with credential-shaped text redacted as in client/0015).

### Configuration (`source-control` entry)

| Field | Type | Default | Validation |
| --- | --- | --- | --- |
| `timeoutMs` | number | 15000 | ≥ 1000 — local commands |
| `networkTimeoutMs` | number | 120000 | ≥ 10000 — fetch, pull, push |
| `outputMaxBytes` | number | 8 MiB | ≥ 64 KiB |
| `maxEntries` | number | 5000 | ≥ 100 — status entries kept before `truncated` |
| `refreshDebounceMs` | number | 250 | 50–2000 |
| `untrackedFiles` | `'all' \| 'normal'` | `'all'` | — passed to `--untracked-files` |
| `trustFile` | absolute path | `source-control-trust.json` in the SQUID home | — |

### Client

New package `@squidharness/squid-client-ui-sidebar-source-control`: tab definition (kind `source-control`, `priority: 'builtin'`, `keepMounted: true`, guide order 15, command `workspace.sourceControl`), body and title slots, the `scm-diff` resource type, locale namespace `sidebarSourceControl`. `ui-primitives` gains `IconCommit`, `IconMinus`, `IconDiscard`, `IconArrowDown`, `IconArrowUp`, `IconSync`, `IconMerge`, `IconStash` (Regular and Medium, client/0002 style) and `GuideArtworkSourceControl`; `IconBranchOutline` exists. As built, `IconMinus` and `IconDiscard` were added; the other actions are words in menus and buttons, as VS Code's overflow menu is, and the sync counts use arrows as text.

### Session log

None. Panel actions are user operations on the repository, not model-visible input; the agent sees their result through its own tools.

## Design

**Packages and roles.** `packages/workspace/source-control` is the Service Provider (git runner, status parser, watcher, operation queue, trust store). `packages/api/source-control` is the Remote BFF, mirroring how `workspace-files` fronts `workspace-changes`. `packages/client/ui-sidebar-source-control` is the consumer. `workspace-changes` becomes a second consumer of the library seam `readStatusRecords` that phase 1 ships before the service exists (AC-2), and `ui-sidebar-files` keeps its decorations.

**Hardened runner.** Every git call goes through `ctx.subprocess.spawn` (no shell). Reads use `GIT_READ_ENV`: `skill-catalog`'s `GIT_ENV` plus `GIT_OPTIONAL_LOCKS=0` (the `git-status` manual recommends `--no-optional-locks` for background status) and `GIT_CONFIG_COUNT=0`. Without optional locks a status read never writes the index, so the `post-index-change` hook never fires and no `core.hooksPath` override is needed. Before every read subcommand go `-c core.fsmonitor=false` and `-c protocol.allow=never`; diffs add `--no-ext-diff --no-textconv`. Filters were verified against git 2.54 with a fixture: `git status` runs a driver's `clean` command while it checks racily clean entries, and `core.fsmonitor=false` does not stop it. Git has no flag that disables every driver, so each read first lists the drivers with `git config --show-scope -z --get-regexp ^filter\.` (which runs no command). For each driver defined in `local` or `worktree` scope, which includes files pulled in by local `include.path`, it passes empty `clean`, `smudge` and `process` commands and `required=false`. Drivers from `system` and `global` scope belong to the user, such as Git LFS, and stay active. A driver name containing `=` cannot be written as `git -c`, so the read refuses the repository. Mutating operations run without the read hardening, because users expect their hooks to run on commit, and therefore require trust. `skill-catalog` keeps its own runner: it runs git only on clones it creates and needs no per-repository filter enumeration.

**Status and refresh.** One status read is `git status --porcelain=v2 -z --branch --show-stash --untracked-files=<mode>`. The in-progress operation comes from files in the git directory (`MERGE_HEAD`, `rebase-merge/`, `rebase-apply/`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`), read the way `git-head.ts` reads `HEAD`. Refresh triggers, coalesced by `refreshDebounceMs` and never overlapping: `fs/observed` events under the root (user and agent writes through `ctx.fs`); every `turn/end` session event; one depth-0 watch on the git directory, which covers `index`, `HEAD`, `FETCH_HEAD` and the other direct entries; an explicit `refresh`, which the client calls on its Refresh button and on window focus; and, from phase 3, completion of the panel's own operations. Branch ref files live below `refs/`, outside a depth-0 watch, so a push or fetch from a terminal updates the sync counts at the next of these triggers. A snapshot is published only when it differs from the last one. No timer runs while no client follows the repository.

**Operations.** A per-repository FIFO queue serializes mutating operations; reads run beside them. Commands: stage `add -- <paths>`; unstage `restore --staged -- <paths>` (`rm --cached` on an unborn head); discard tracked `restore -- <paths>`, untracked `clean -f -- <paths>` after AC-7's confirmation; commit `commit -F -` with the message on stdin (`--amend` for amend); checkout `switch <branch>` or `switch -c <name> [<from>]`, `switch --detach <ref>`; publish `push -u <remote> <branch>`; sync `pull` then `push`, stopping after a failed pull as VS Code does. Network commands use `networkTimeoutMs` and keep `GIT_TERMINAL_PROMPT=0`, so a missing credential fails fast instead of hanging.

**Trust store.** A JSON file in the SQUID home keyed by `WorkspaceId` (a UUID, never the path), written through `ctx.fs`. Alternatives: a field on the workspace registry record (couples the registry to git), or the credentials record API (meant for secrets). The file keeps the decision local and revocable.

**Client.** The body is a `defineStore` keyed by tab that consumes the `follow` stream and holds view state (expanded groups, list/tree mode, selection, commit draft). It reuses `FileTypeIcon`, `PathLabel`, `DisclosureRow`, `MenuSurface`, `Modal`, `Tooltip` and the Files tab's git letter and tone tables (moved to a shared module). The diff resource reuses `FileDiff` from `ui-deliverables` and fetches through the BFF. No virtualized list primitive exists; the entry cap bounds the DOM, and a windowed list is a follow-up if large repositories show it is needed.

**Alternatives considered.** A JavaScript git library (isomorphic-git) would avoid spawning but was already rejected for this repository (`.agents/notes/implemented/feature/2026-12-14-skill-catalog-sources.md`) and would not honour the user's credential helpers. Extending `workspace-files` instead of a new seam would mix file access with repository operations and their trust model. Polling status on a timer, like spec 0005's branch read, was rejected because `git status` costs far more than reading `HEAD`.

## Risks and mitigations

- **Repository-chosen commands on read** — the hardened runner and AC-1's fixture test, which also asserts that an unhardened `git status` does run the fixture's monitor, filter and hook, so the fixture stays a real attack.
- **The turn recorder still runs repository commands** — `workspace-changes` snapshots each turn with `git add` into a private index, which runs the repository's filters and monitor. It is outside this spec's reads and is follow-up work: the recorder must adopt the same driver blanking, which also changes the recorded blobs for filtered files.
- **The agent and the user writing the same repository** — reads take no optional locks; the panel's writes are serialized and surface `index.lock` instead of deleting it; the agent's own git runs unchanged.
- **Large repositories** — `maxEntries`, `outputMaxBytes`, timeouts, and the debounce; status is never polled.
- **Destructive actions** — Discard and Undo Last Commit confirm with a count; no force push, no branch deletion in this spec.
- **Credentials in errors** — stderr redaction from client/0015 applies to every message the BFF returns.
- **Ctrl+Enter meaning** — in the composer it queues a message; in the commit box it commits. The binding is scoped to the focused field, as in VS Code.

## Rollout

Enabled in the `web-app` bundle (Web and Desktop) as three rows: `source-control`, `api-source-control`, and the client entry next to the other sidebar entries. No migration. The Files tab change is additive. Upgrade-guide entry: none, no breaking change.

## Implementation plan

1. **Hardened status reader** — read settings, filter-driver enumeration, porcelain v2 parser and grouping as a library in `packages/workspace/source-control`, fixture repositories for AC-1 and AC-3; switch `workspace-changes` to it (AC-1 status half, AC-2, AC-3). The diff half of AC-1 lands with the diff in phase 2.
2. **Read-only panel**, in two parts.
   - **2a** — BFF `follow` and `refresh` with the refresh triggers, client tab with groups, rows, header with branch and sync counts, empty and error states, Ctrl/Cmd+Shift+G, icons; a row opens the file (AC-4, part of AC-14).
   - **2b** — diff tabs through an `scm-diff` resource with the diff half of AC-1 (AC-1 diff, AC-11, AC-12). The BFF's `diff` reads repository sides with `git cat-file blob` and the working side through `ctx.fs` without following symbolic links; the tab draws `FileDiff`, which `ui-deliverables` now exports. A row opens its comparison, and an inline Open File button opens the file.
   - **2c** — the list/tree toggle and the keyboard and accessibility pass (AC-14). The rows form one ARIA tree with a single tab stop; tree mode compacts single-child folder chains as VS Code does; the row context menu carries every row action; the chip shows the change count.
3. **Local write operations** — trust store and prompt, stage/unstage/discard, commit box, commit and amend, primary button states, operation queue (AC-5 to AC-9, AC-13). Done: the library's builders, queue and trust store, the BFF's write methods, and the view's commit box, row actions, Space and Delete, confirmations and trust prompt.
4. **Branches and remotes** — branch picker, checkout and create, fetch, pull, push, publish, sync, stash and pop, abort (AC-10). Done, with the failure line's follow-ups (Pull, Open Connectors settings, Retry, Stash & Switch, Publish) and AC-12 extended to the network operations.
5. **Follow-up specs** — commit graph with incoming/outgoing commits, hunk and line staging from the diff gutter, conflict resolution in the editor, commit message generation with the Session's model. Written as [workspace/0007](0007-source-control-follow-ups.md).

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/workspace/source-control/tests/hardening.spec.ts`, `packages/workspace/source-control/tests/diff.spec.ts` | ☑ |
| AC-2 | `packages/deliverables/workspace-changes/tests/status.spec.ts` | ☑ |
| AC-3 | `packages/workspace/source-control/tests/porcelain-v2.spec.ts` | ☑ |
| AC-4 | `packages/api/source-control/tests/follow.spec.ts` | ☑ |
| AC-5 | `packages/api/source-control/tests/trust.host.spec.ts`, `packages/client/ui-sidebar-source-control/tests/commit.client.spec.tsx` | ☑ |
| AC-6 | `packages/workspace/source-control/tests/operations.host.spec.ts`, `packages/api/source-control/tests/trust.host.spec.ts` | ☑ |
| AC-7 | `packages/client/ui-sidebar-source-control/tests/discard.client.spec.tsx` | ☑ |
| AC-8 | `packages/client/ui-sidebar-source-control/tests/commit.client.spec.tsx`, `packages/api/source-control/tests/trust.host.spec.ts` | ☑ |
| AC-9 | `packages/client/ui-sidebar-source-control/tests/primary-action.client.spec.ts` | ☑ |
| AC-10 | `packages/workspace/source-control/tests/remote-ops.host.spec.ts`, `packages/client/ui-sidebar-source-control/tests/commit.client.spec.tsx` | ☑ |
| AC-11 | `packages/client/ui-sidebar-source-control/tests/diff.client.spec.tsx`, `packages/workspace/source-control/tests/diff.spec.ts` | ☑ |
| AC-12 | `packages/api/source-control/tests/follow.spec.ts` | ☑ |
| AC-13 | `packages/workspace/source-control/tests/queue.host.spec.ts` | ☑ |
| AC-14 | `packages/client/ui-sidebar-source-control/tests/a11y.client.spec.tsx` | ☑ |
