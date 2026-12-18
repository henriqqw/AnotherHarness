---
description: "Hardened git status reading for Source Control views: runs none of the repository's own commands, parses porcelain v2, and groups changes as VS Code does."
kind: "package-library"
---

# @squidharness/squid-source-control

English | [中文](README.zh.md)

## Summary

Reads a repository's git status for Source Control views without running any command the repository chose. A plain `git status` runs the repository's `core.fsmonitor` command, its configured clean filters, and the `post-index-change` hook; this package turns each off. It parses `git status --porcelain=v2` into the head (branch, upstream, ahead and behind), the stash count, and changes grouped as VS Code groups them: Merge Changes, Staged Changes, and Changes. The Files tab reads through it via `@squidharness/squid-workspace-changes`, the Source Control view via `@squidharness/squid-api-source-control`; the design is [spec 0006](../../../specs/workspace/0006-source-control-panel.md).

## Table of Contents

- [Hardened reads](#hardened-reads)
- [Status model](#status-model)
- [Comparisons](#comparisons)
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

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Reads only** — this package does not stage, commit, switch branches or reach remotes; those operations are later phases of spec 0006.
- **The turn recorder is not hardened yet** — `@squidharness/squid-workspace-changes` still records turn snapshots with `git add` into a private index, which runs the repository's filters and monitor; moving it onto these settings is follow-up work.
- **One repository per read** — nested repositories and submodule contents are not read; a submodule appears as one entry flagged `submodule`.
- **Stored content against disk content** — a comparison reads the repository side as stored and the working side as on disk, without running filters. With line-ending conversion or Git LFS, a file can show differences that `git diff` hides.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
