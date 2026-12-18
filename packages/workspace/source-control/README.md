---
description: "Hardened git status reading for Source Control views: runs none of the repository's own commands, parses porcelain v2, and groups changes as VS Code does."
kind: "package-library"
---

# @squidharness/squid-source-control

English | [中文](README.zh.md)

## Summary

Reads a repository's git status for Source Control views without running any command the repository chose. A plain `git status` runs the repository's `core.fsmonitor` command, its configured clean filters, and the `post-index-change` hook; this package turns each off. It parses `git status --porcelain=v2` into the head (branch, upstream, ahead and behind), the stash count, and changes grouped as VS Code groups them: Merge Changes, Staged Changes, and Changes. It also builds the write commands a trusted workspace runs. The Files tab reads through it via `@squidharness/squid-workspace-changes`, the Source Control view via `@squidharness/squid-api-source-control`; the design is [spec 0006](../../../specs/workspace/0006-source-control-panel.md).

## Table of Contents

- [Hardened reads](#hardened-reads)
- [Status model](#status-model)
- [Comparisons](#comparisons)
- [Operations](#operations)
- [History](#history)
- [Block and line actions](#block-and-line-actions)
- [Conflict markers](#conflict-markers)
- [Message input](#message-input)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="hardened-reads"></a>
## Hardened reads

`readStatusRecords(git, cwd, options, signal)` and `readRepositoryStatus(git, cwd, options, signal)` take any runner that executes the git binary without a shell. Every command runs with `GIT_READ_ENV`: no terminal or credential prompt, no LFS download, no optional locks (so the index is never written and `post-index-change` never fires), command-line configuration cleared, and the C locale. A read runs three commands:

1. `git rev-parse --show-toplevel --absolute-git-dir` locates the repository and its git directory, which a linked worktree keeps elsewhere. Git's "not a git repository" and "dubious ownership" refusals come back as `ScmUnavailable` values; other failures throw.
2. `git config --show-scope -z --get-regexp ^filter\.` names every filter driver and the scope that defined it. `repositoryFilterDrivers` keeps the drivers defined in local or worktree configuration, including files that configuration includes. Drivers from system and global configuration, such as Git LFS, belong to the user and stay active. A driver name containing `=` cannot be overridden with `git -c`, so the read refuses with `UnsafeRepositoryConfigError`.
3. `git status --porcelain=v2 -z --branch --show-stash` runs with `readHardeningArgs`: `core.fsmonitor=false`, `protocol.allow=never`, and, for each repository driver, empty `clean`, `smudge` and `process` commands with `required=false`.

A status output larger than the runner's output cap throws `StatusOutputTooLargeError`, because the cap keeps only the tail and the branch headers are lost.

`SubprocessGitRunner` runs git through the `subprocess` service without a shell, under a timeout and an output cap, and `resolveGitExecutable` finds git once, treating the macOS developer-tools stub as missing.

-----

<a id="status-model"></a>
## Status model

`parseStatusV2(stdout, limit)` follows the format in the `git-status` manual. It reads the `# branch.*` and `# stash` headers and ignores headers it does not know. It reads ordinary (`1`), renamed or copied (`2`, whose source path is the next NUL-terminated field), unmerged (`u`) and untracked (`?`) records, keeping the first `limit` and reporting `truncated` past it. Ignored (`!`) records are skipped, and any other record type throws.

`groupRecords(records)` produces `ScmGroups`. Unmerged paths go to `merge` with their two-letter conflict code (`DD`, `AU`, `UD`, `UA`, `DU`, `AA`, `UU`). The staged letter goes to `index`. The unstaged letter and untracked paths go to `workingTree`, so a path staged and edited again appears in both groups. Paths stay relative to the repository root. The browser-safe types live in [`src/types.ts`](src/types.ts) and are exported from `./types`.

-----

<a id="comparisons"></a>
## Comparisons

`readFileDiff(git, cwd, request, readWorking, options, signal)` compares one changed path the way its group defines it: Changes compare the index with the working file, Staged Changes compare `HEAD` with the index, and Merge Changes compare `HEAD` with the working file; a rename reads its old side from `origPath`. Repository sides come from `git cat-file blob`, which applies no filter, textconv or external diff driver, after `git cat-file -s` checks the size; the caller reads the working side. A path that is absolute, climbs out with `..`, names the git directory, or (on Windows) holds a colon throws `UnsafeRepositoryPathError` before any command runs. A side above `maxFileBytes` makes the comparison `oversized`, and a NUL byte makes it `binary`. `compareText` produces three-line-context hunks and degrades to whole-file replacement past `diffTimeoutMs`; `@squidharness/squid-workspace-changes` uses the same function for its turn comparisons.

-----

<a id="operations"></a>
## Operations

The write side is a set of argument builders and helpers that a Host service runs with the repository's own configuration, after the user trusts the workspace:

- `stageArgs`, `unstageArgs` (`rm --cached` on an unborn head), `discardPlan` (`restore --worktree` for tracked paths, `clean -f -d` for untracked ones) and `commitCommand` (`commit -F -`, the message on standard input) put every path after `--`; `checkedPaths` refuses a path `isRepositoryPath` rejects.
- `checkoutArgs` builds `switch` for a local branch, `switch --track` for a remote one, `switch -c` to create, and `switch --detach`; `isBranchName` and `isRefName` check names first. `pushArgs` never forces and adds `-u` to publish. `parseRefs` reads `REFS_QUERY`'s `for-each-ref` output.
- `RepositoryQueue` runs one operation per repository at a time, in order. `runOperation` runs git with `GIT_WRITE_ENV` (no prompts, the C locale) and throws `ScmOperationError` with a `ScmFailureCode` that `classifyFailure` derives from Git's output, which `redactCredentials` and `failureText` clean first.
- `TrustStore` records trusted workspaces by opaque key in a JSON file. `readInProgress` names a merge, rebase, cherry-pick or revert in progress from the git directory.

-----

<a id="history"></a>
## History

The Source Control Graph ([spec 0007](../../../specs/workspace/0007-source-control-follow-ups.md)) reads through four pure helpers, all local reads under the read hardening. `historyArgs` builds `git log --topo-order -z` over `HEAD` and, when there is one, `@{upstream}`, with `--no-show-signature` so `log.showSignature` cannot start the signature program; `parseHistory` returns `ScmCommit` values (hash, parents, author, date, subject, refs). `AHEAD_BEHIND_ARGS` and `parseAheadBehind` tell outgoing from incoming commits. `commitFilesArgs` and `parseCommitFiles` list the paths a commit changed against its first parent. `readFileDiff` takes a `commit` side, which compares `<hash>^1:<path>` with `<hash>:<path>`; every helper accepts only full object names (`isCommitHash`).

-----

<a id="block-and-line-actions"></a>
## Block and line actions

`selectionCommand(git, repository, request, readWorking, options, signal)` turns a comparison's block or line action ([spec 0007](../../../specs/workspace/0007-source-control-follow-ups.md)) into one `git apply` with its patch on standard input. It reads both sides afresh with `readDiffSides` (the reader behind `readFileDiff`), checks with `pickedLines` that every picked hunk is still the hunk shown (otherwise `scm/patch-failed`), and computes with `applyPickedLines` the text the target should hold: stage applies the picks to the index's text, while unstage and discard revert them in the index's or the working file's text. An unpicked removal keeps its line and an unpicked addition is left out; a missing final newline and carriage returns are kept. `textPatch` writes the patch from the target's current text, so Git refuses it if the target moved; stage and unstage add `--cached`. A request that picks no change, a context line, an untracked file or a rename in Changes throws `InvalidSelectionError`.

-----

<a id="conflict-markers"></a>
## Conflict markers

`parseConflicts(text)` lists the conflict regions Git writes into a working file ([spec 0007](../../../specs/workspace/0007-source-control-follow-ups.md)): `<<<<<<< current`, an optional diff3 `||||||| base`, `=======` and `>>>>>>> incoming`, with exactly seven marker characters. A region the file does not close is ignored, and an opening inside an open region starts it again. `resolveConflict(text, index, choice)` keeps the current side, the incoming side, or both (current first), drops the markers and the base, and leaves every other byte alone, carriage returns included; it throws `ConflictChangedError` when the index names no region. `sameConflict` compares a region with the one a tab showed, and `markResolvedPlan` builds one `git add` for kept paths and one `git rm` for removed ones.

-----

<a id="message-input"></a>
## Message input

A generated commit message is drafted from the staged changes ([spec 0007](../../../specs/workspace/0007-source-control-follow-ups.md)). `STAGED_SUMMARY_ARGS` and `STAGED_DIFF_ARGS` read them from the index with `--no-ext-diff` and `--no-textconv`, so a repository-chosen diff program never runs. `messageInput(nameStatus, diff, maxBytes)` gives one `<letter> <path>` line per staged path and the diff cut to `maxBytes` at the last whole line, never inside a character. `messagePrompt` puts the two together and says when the diff was cut; `MESSAGE_INSTRUCTION` is the fixed instruction the request carries.

-----

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No line staging for renames in Changes** — an intent-to-add rename is staged whole; binary, oversized and untracked files have no line actions.
- **The turn recorder is not hardened yet** — `@squidharness/squid-workspace-changes` still records turn snapshots with `git add` into a private index, which runs the repository's filters and monitor; moving it onto these settings is follow-up work.
- **One repository per read** — nested repositories and submodule contents are not read; a submodule appears as one entry flagged `submodule`.
- **Stored content against disk content** — a comparison reads the repository side as stored and the working side as on disk, without running filters. With line-ending conversion or Git LFS, a file can show differences that `git diff` hides, and a discard of picked lines there fails with `scm/patch-failed`, because `git apply` converts the working file before matching.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
