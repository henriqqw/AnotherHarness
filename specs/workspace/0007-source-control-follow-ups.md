# 0007 — Source Control follow-ups: graph, line staging, conflicts, message generation

| Field | Value |
| --- | --- |
| Status | implemented: steps 1–3 approved (owner go-ahead, 2026-12-17 and 2026-12-18); step 4 implemented on the owner's instruction to finish every step, and its model-access choice under Risks approved as built (2026-12-18) |
| Area | workspace, api, client |
| Owner | henriqqw |
| Created | 2026-12-17 |
| Related | [workspace/0006 Source Control panel](0006-source-control-panel.md) (implementation plan step 5 names these four), [client/0015 GitHub connector](../client/0015-github-connector.md), [privacy/0002](../privacy/0002-user-data-privacy-by-default.md) |

## Problem

Spec 0006 gave SQUID VS Code's Source Control view: groups, whole-file stage, unstage and discard, commits, branches and remotes. Four parts of VS Code's view are still missing, and users who come from VS Code reach for them first:

- **History.** VS Code's Source Control Graph lists the branch's commits, marks the ones the remote has that the branch lacks (incoming) and the ones the branch has that the remote lacks (outgoing), and opens a commit's changes. SQUID shows only `↓n ↑m`, so a user cannot see what a Sync will bring in or send out.
- **Partial staging.** VS Code stages, unstages or reverts one change block or a selection of lines from the comparison's gutter. SQUID stages whole files, so splitting a file's edits into two commits needs a terminal.
- **Conflicts.** After a merge, rebase or pull with conflicts, SQUID lists the paths under Merge Changes and compares `HEAD` with the working file, but offers no way to pick a side. The user has to edit the conflict markers by hand.
- **Commit messages.** VS Code's commit box has a button that drafts a message from the staged changes with a language model. SQUID has the Session's model, but the commit box cannot ask it.

## Goals

- A **Graph** section in the Source Control tab: the current branch's history with its upstream, incoming and outgoing commits marked, each commit opening its changes.
- **Stage, unstage and discard a change block or selected lines** from a Source Control comparison tab.
- **Resolve conflicts** in a Merge Changes comparison: Accept Current, Accept Incoming or Accept Both per conflict, then stage the file as resolved.
- **Generate a commit message** from the staged changes with the Session's model, written into the commit box for the user to edit.

## Non-goals

- A three-way merge editor with a result pane. The marker actions cover the common case; the editor is a later spec.
- Rewriting history: interactive rebase, squash, reorder, cherry-pick or revert from the graph.
- Graphs of every branch at once. The graph shows the current branch and its upstream.
- Generating messages without the user's action, or committing a generated message without the user pressing Commit.
- Line staging for binary, oversized, submodule or symbolic-link entries.

## User-visible behavior

### Graph

A collapsible **Graph** section sits under the groups, collapsed by default. Each row is a commit: a lane glyph, the subject, the author and a relative date, and ref badges (the branch, its upstream, tags). Commits the upstream has and the branch lacks come first under an **Incoming** marker; commits the branch has and the upstream lacks carry an **Outgoing** marker. The section loads 50 commits and offers **Load more**. Opening a commit opens a tab listing its changed files, each opening a comparison of the commit's parent with the commit. A merge commit compares against its first parent. Fetch, Pull, Push and Sync refresh the section. Nothing in the section reaches the network.

### Line staging

In a Changes comparison, each change block has **Stage Block** and **Discard Block** actions in its gutter, and a line selection adds **Stage Selected Lines** and **Discard Selected Lines**. In a Staged Changes comparison the actions are **Unstage Block** and **Unstage Selected Lines**. A discard of lines confirms first, as a whole-file discard does. After an action the comparison reads again. An untracked file has no block actions; staging it whole is the first step, as in VS Code.

### Conflicts

A Merge Changes comparison of a file with conflict markers shows each conflict with **Accept Current**, **Accept Incoming** and **Accept Both** above it, as VS Code does. Choosing one rewrites that conflict in the working file. When no markers remain, the comparison offers **Mark as Resolved**, which stages the file and moves it out of Merge Changes. A file deleted on one side (`DU`, `UD`) offers **Keep File** and **Delete File** instead.

### Message generation

The commit box has a **Generate Commit Message** button. It sends the staged diff (capped, see Contracts) to the Session's model with a fixed instruction, streams the answer into the box, and can be stopped. The button is disabled when nothing is staged or the Session has no model. The message is never committed by this action. As built, the button is a sparkle icon in the commit box whose tooltip names the model; it turns into Stop while the message streams in, the draft is replaced only once the first words arrive (a request that fails or is stopped first keeps the user's draft), and the box and the commit button are read-only until the stream ends.

## Acceptance criteria

- **AC-1** — Given a branch 2 commits ahead of and 3 commits behind its upstream, when the Graph opens, then it lists the 3 incoming commits under Incoming, marks the 2 outgoing commits, and shows the branch and upstream badges, without a fetch.
- **AC-2** — Given a commit in the Graph, when it is opened, then a tab lists its changed files and each opens a comparison of the first parent with the commit, read through the hardened reader of 0006.
- **AC-3** — Given a file with two change blocks in Changes, when the user stages one block, then the index holds that block only, the working file is unchanged, and the file appears in both Staged Changes and Changes.
- **AC-4** — Given a selection of added and removed lines inside one block, when the user stages the selected lines, then only those lines reach the index, and unstaging the same lines from Staged Changes restores the previous index exactly.
- **AC-5** — Given a selected block in Changes, when the user discards it and confirms, then the working file loses that block only; Cancel changes nothing.
- **AC-6** — Given a file in Merge Changes with two conflicts, when the user accepts current for the first and both for the second, then the working file holds those choices without markers, and Mark as Resolved stages it.
- **AC-7** — Given staged changes and a Session with a model, when the user presses Generate Commit Message, then the box fills with the streamed message, Stop ends the stream, and no commit runs; with nothing staged, the button is disabled.
- **AC-8** — Given the staged diff exceeds `messageDiffMaxBytes`, when a message is generated, then the request holds only the per-file summary and the first `messageDiffMaxBytes` of the diff, and the box says it was truncated.
- **AC-9** — Given the Graph, line staging and conflict actions, then every visible string and accessible name comes from the locale dictionaries, and each action is reachable by keyboard.

## Contracts

### Library (`@squidharness/squid-source-control`)

- `historyArgs({ limit, skip }, upstream)` and `parseHistory(stdout)`: `git log --topo-order -z --no-show-signature --format=<hash, parents, author, author date, decorations, subject> --max-count=<limit> --skip=<skip> HEAD [@{upstream}]` under the read hardening. `AHEAD_BEHIND_ARGS` is `git rev-list --topo-order --left-right HEAD...@{upstream}`, which `parseAheadBehind` splits into outgoing and incoming. `commitFilesArgs` and `parseCommitFiles` list a commit's paths with `git diff-tree --name-status -M` against its first parent (`--root` for a root commit).
- `selectionCommand(git, repository, request, readWorking, options, signal)`: reads both sides afresh, checks each picked hunk against the one shown (`pickedLines`), computes the target's new text (`applyPickedLines`: the picks applied to the index for stage, reverted in the index for unstage and in the working file for discard), and returns `git apply [--cached] --whitespace=nowarn -` with a patch from the target's current text (`textPatch`) for standard input. Building the patch from the target's own text, instead of reversing the comparison's patch, needs no `--reverse` and no `--recount`, and keeps a missing final newline.
- `parseConflicts(text)` and `resolveConflict(text, index, choice)`, for `<<<<<<<`, `|||||||` (diff3), `=======` and `>>>>>>>` markers, preserving the file's line endings. `sameConflict(a, b)` compares a region with the one shown; `markResolvedPlan(targets)` builds `git add` for kept paths and `git rm` for removed ones.

### Remote (BFF `sourceControl` namespace)

- `history(skip)` → `{ commits: ScmCommit[]; incoming: string[]; outgoing: string[]; more: boolean }`; the page size is `historyPageSize`. Needs no trust.
- `commitChanges(hash)` → the changed paths of a commit; `diff` gains a `commit` side, with the request's `commit`, comparing `<hash>^1:<path>` with `<hash>:<path>`. Both refuse anything but a full object name with `gateway/bad-request`.
- `applySelection({ path, origPath?, action: 'stage' | 'unstage' | 'discard', selection })`, where each entry names a hunk index, the hunk as shown and, for lines, their indexes in it; the side follows from the action. Stage and discard need trust, as their whole-file forms do; unstage changes only the index and does not. Runs in the repository queue.
- `conflicts(path)` → `{ kind: 'conflicts'; regions }`, or `missing`, `binary`, `oversized`; a read, so it needs no trust.
- `resolveConflict({ path, index, choice, shown })` rewrites one region of the working file through `ctx.fs`, guarded by the file's version, after checking it still holds `shown` at `index` (else `scm/patch-failed`); `markResolved([{ path, remove? }])` refuses a kept file with markers (`scm/markers-remain`), then runs `git add` and `git rm`. Both need trust. One region per call keeps each choice a single undoable step in the working file, where a list of choices would have to agree on indexes that shift as regions are replaced.
- `messageInput()` → `{ files, summary, diff, truncated }`: one `<letter> <path>` line per staged path and the staged diff, cut to `messageDiffMaxBytes` at a line boundary; read with `--no-ext-diff --no-textconv`, so it needs no trust.
- `messageModel()` → `{ kind: 'ready'; provider; model }` or `{ kind: 'unavailable' }`.
- `generateMessage()` → a stream of `start` (model, `truncated`), `text` pieces and `done`, or one `failed`. The BFF calls `ctx.llm.stream` with `MESSAGE_INSTRUCTION` as the system prompt and `messagePrompt(input)` as the one user message, on the provider and model of the Session's last request header. Nothing is sent when nothing is staged; aborting the call aborts the model request.

New error codes: `scm/patch-failed` (Git rejected the patch, for example because the file changed), `scm/markers-remain`.

### Configuration (`source-control` entry)

| Field | Type | Default | Validation |
| --- | --- | --- | --- |
| `historyPageSize` | number | 50 | 10–500 |
| `messageDiffMaxBytes` | number | 65536 | ≥ 4096 |

### Session log

Message generation is a model request outside the conversation. As built, it is not recorded in the Session log and not counted as usage, like session-title requests outside the agent loop ([spec session/0002](../session/0002-local-usage-dashboard.md) counts only the conversation's requests); it carries no Session id, so it neither flushes nor shares the conversation's cache. See Risks for the reasoning.

## Design

The graph and conflict parsing are pure functions in the library with fixture tests; the BFF only runs commands and reads files, as in 0006. Lane layout runs in the client from the parent hashes, so the wire carries no geometry. Line staging reuses the comparison tab's `FileDiff` hunks: the selection names hunk and line indexes, the library rebuilds the patch from the target's own text, so the counts always match and no `--recount` is needed. The patch is built on the Host from a fresh read, and each picked hunk carries the hunk the tab showed, so a stale tab cannot stage lines that are no longer there: the Host answers `scm/patch-failed`, as Git does when the target moves before the patch applies, and the tab reads again.

Alternatives considered: a `git add -p` driver (interactive, needs a terminal, rejected); writing blobs with `git hash-object` and `git update-index` (more control, but re-implements what `git apply` validates, rejected).

## Risks and mitigations

- **Model access from a panel** — the commit box is not a conversation. Decision as built, approved by the owner (2026-12-18): the BFF calls the Host's model runtime (`ctx.llm.stream`) directly, the path compaction and the experimental auto-review already use, so no new one-shot service was added. The route is the provider and model of the Session's last request header and nothing else: a Session that has not sent a request yet offers no button, instead of guessing from the agent's default, and the source-control entry takes no new package dependency. The request is not written to the Session log and not counted as usage, following session titles; the cost is that its tokens show only at the provider, which the BFF README lists as a limitation. Reversing either choice later (logging a `scm/message-request` event, or routing through the pending model selection) touches only `generateMessage` and the persistence catalog.
- **Sending code to a model** — the staged diff leaves the machine when the model is remote. The button names the model in its tooltip, sends nothing until pressed, and caps the diff (AC-8).
- **Patch drift** — the working file can change between reading and applying. `git apply` refuses a patch that does not match, and the tab shows `scm/patch-failed` and reads again.
- **Line endings** — conflict resolution writes the file back with its own line endings, and line actions patch the target's own text, so CRLF files apply; with line-ending conversion, discarding picked lines can still fail with `scm/patch-failed` (see the library README).

## Rollout

Same entries as 0006 in the `web-app` bundle; no new package. Each part ships behind nothing: an approved part lands with its tests. No migration.

## Implementation plan

1. **Graph** — library history parsing and incoming/outgoing marks, BFF `history` and `commitChanges`, client Graph section and commit tab (AC-1, AC-2, part of AC-9). Done. The commit tab is its own tab type, `scm-commit`, at `squid-resource://scm-commit/session/<session>/<hash>`; the Graph reads again after every operation and whenever the head or stash count changes. Dates are relative, in the browser's language through `Intl.RelativeTimeFormat`.
2. **Line staging** — library patch builder, BFF `applySelection`, comparison gutter actions (AC-3 to AC-5). Done. `FileDiff` gained an optional `selection` layer: the caller's buttons in each hunk header and a pick control over each changed line's number, with Shift extending the pick within a hunk; a bar acts on the picked lines. Lines are picked with these controls, not with a text selection. Renamed entries in Changes, untracked, binary and oversized files offer no action.
3. **Conflicts** — library marker parsing and resolution, BFF `resolveConflict` and `markResolved`, comparison actions (AC-6). Done. The Merge Changes tab reads its regions with `conflicts(path)` on every read of the comparison and lists them above the hunks as cards with both sides; the trust question and failure line are shared with the line actions (`guarded.tsx`). A conflict with a deleted side is any entry whose code holds `D` (`DU`, `UD`, `DD`).
4. **Message generation** — library `messageInput`, `messagePrompt` and `MESSAGE_INSTRUCTION`, BFF `messageInput`, `messageModel` and `generateMessage`, commit-box button (AC-7, AC-8, the rest of AC-9). Done, with the model-access choice recorded under Risks.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/workspace/source-control/tests/history.host.spec.ts`, `packages/api/source-control/tests/history.host.spec.ts`, `packages/client/ui-sidebar-source-control/tests/graph.client.spec.tsx` | ☑ |
| AC-2 | `packages/api/source-control/tests/history.host.spec.ts`, `packages/client/ui-sidebar-source-control/tests/graph.client.spec.tsx` | ☑ |
| AC-3 | `packages/workspace/source-control/tests/selection.host.spec.ts`, `packages/api/source-control/tests/selection.host.spec.ts`, `packages/client/ui-sidebar-source-control/tests/selection.client.spec.tsx` | ☑ |
| AC-4 | `packages/workspace/source-control/tests/selection.host.spec.ts`, `packages/client/ui-sidebar-source-control/tests/selection.client.spec.tsx` | ☑ |
| AC-5 | `packages/workspace/source-control/tests/selection.host.spec.ts`, `packages/api/source-control/tests/selection.host.spec.ts`, `packages/client/ui-sidebar-source-control/tests/selection.client.spec.tsx` | ☑ |
| AC-6 | `packages/workspace/source-control/tests/conflicts.spec.ts`, `packages/api/source-control/tests/conflicts.host.spec.ts`, `packages/client/ui-sidebar-source-control/tests/conflicts.client.spec.tsx` | ☑ |
| AC-7 | `packages/api/source-control/tests/message.host.spec.ts`, `packages/client/ui-sidebar-source-control/tests/message.client.spec.tsx` | ☑ |
| AC-8 | `packages/workspace/source-control/tests/message.spec.ts`, `packages/api/source-control/tests/message.host.spec.ts`, `packages/client/ui-sidebar-source-control/tests/message.client.spec.tsx` | ☑ |
| AC-9 | `packages/client/ui-sidebar-source-control/tests/a11y.client.spec.tsx`, `packages/client/ui-sidebar-source-control/tests/graph.client.spec.tsx` | ☑ |
