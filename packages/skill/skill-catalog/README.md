---
description: "The skill catalog for users and maintainers who add Git repositories or folders as skill sources, review and install skills from them, and serve the installed skills to agents with integrity checks."
kind: "package-reference"
---

# @squidharness/squid-skill-catalog

English | [中文](README.zh.md)

## Summary

Add a Git repository or a folder as a skill source, refresh it to list the skills it holds, and install one after reviewing every file it contains. Agents receive exactly the reviewed bytes: a skill whose files change on disk is withheld until you reinstall or remove it, and a disabled skill stays installed but hidden. Only Refresh on a Git source runs Git, and nothing updates without a new review. Choose it to share skills across machines or teams; author your own skills in `~/.squid/skills` instead.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The common path is the Web UI's **Settings → Skills** section ([`ui-settings-skills`](../../client/ui-settings-skills/README.md)): add a source, Refresh it, Install a skill from the review, then enable, disable, view, or remove it on the Installed tab. The [Skills guide](../../../docs/user/guide/skills.md) walks through it.

### When to choose it

Use the catalog when skills come from someone else, such as a team repository or a shared folder, and should reach agents only after a review. Avoid it for skills you write and edit yourself: installed copies are read-only to the catalog, and an edit marks the skill modified. Put those in `~/.squid/skills`, which [`skill-filesystem`](../skill-filesystem/README.md) discovers.

### Minimal configuration

The shipped `web-app` profile mounts the row with its managed root under the SQUID home; the row requires `ctx.skills`, `ctx.storageDomain`, and `ctx.subprocess`, and source edits also require `ctx.settings`.

```yaml
- id: skill-catalog
  name: '@squidharness/squid-skill-catalog'
  config:
    root: !!js squidHomePath('skill-catalog')
```

| Field | Default | Meaning |
|---|---|---|
| `root` | required | Absolute managed root for clones, installed copies, staging, and an empty hooks directory |
| `sources` | `[]` | Sources the user added; `addSource` and `removeSource` write it through the settings service |
| `allowedGitProtocols` | `['https', 'ssh']` | Git transports a source URL may use, from `https`, `ssh`, `http`, `git`, and `file`; must not be empty |
| `gitTimeoutMs` | `120000` | Deadline of one Git command |
| `gitOutputMaxBytes` | `65536` | Bytes of Git output kept for a failure message |
| `maxSkillBytes` | `8388608` | Total file bytes one skill may hold |
| `maxFilesPerSkill` | `256` | Files one skill may hold |
| `scanMaxDepth` | `4` | Directory levels below a source root that discovery visits |
| `rank` | `450` | Registry rank of installed skills within the global layer |

The generated [configuration catalog](../../../docs/config-catalog.md#squidharnesssquid-skill-catalog) is the exhaustive source for every accepted field.

### Sources

A source is `{ kind: 'git', url, ref? }` or `{ kind: 'local', path }`, and the Host assigns its id from the last segment of the URL or path (`team-skills`, then `team-skills-2`). A Git URL's protocol must be in `allowedGitProtocols`: its scheme, `ssh` for the `user@host:path` form, or `file` for a bare path. A `<transport>::` URL, a leading `-`, and a user name or password in an `http`, `https`, or `git` URL are refused, so credentials stay in your credential helper. `ref` names a branch or tag; without it the clone follows the default branch. A folder path must be absolute and exist. A refused request fails with `skill-catalog/invalid-source` and its reason and saves nothing; a refused entry written into the profile patch by hand fails the row at load, and one that arrives through a live profile edit is listed as unavailable.

### Refresh and discovery

Refresh is the only operation that reads a source anew, and nothing is listed before the first one. On a Git source it runs a hardened shallow clone of one branch into staging, records the commit, and publishes the clone over the previous one; a failed, timed-out, or unavailable Git keeps the previous clone, commit, and listing, and the source shows the error. On a folder it rescans the folder and runs nothing. After a Host restart, the first listing rescans existing clones and refreshed folders without Git.

A skill is a directory holding `SKILL.md`, at most `scanMaxDepth` levels below the source root; the root itself may be one. Discovery skips `.git`, enters hidden directories such as `.claude/skills`, never follows a link, and does not descend into a skill. A skill is valid when its frontmatter parses with the parser shared with `skill-filesystem`, its name is valid and unique in the source, it holds only regular files and directories, and it stays within the limits. The listing shows an invalid skill's path with its first reason: `frontmatter-missing`, `frontmatter-invalid`, `name-invalid`, `name-duplicate`, `symbolic-link` (a link, a Windows junction, or a Git `120000` entry), `submodule` (a Git `160000` entry), `special-file`, `too-many-files`, or `too-large`. Preview and install refuse it with every reason.

### Review and install

The review lists every file with its size, SHA-256, executable bit, and two flags, and returns a tree hash: the SHA-256 of the JSON array of `[path, executable, sha256]` triples sorted by path in code-point order. A file is flagged **script** when its executable bit is set, it starts with `#!`, or its extension is one of `.sh`, `.bash`, `.zsh`, `.fish`, `.ps1`, `.psm1`, `.bat`, `.cmd`, `.exe`, `.dll`, `.so`, `.dylib`, `.py`, `.js`, `.mjs`, `.cjs`, `.ts`, `.rb`, `.pl`, `.php`, `.lua`, `.jar`, `.bin`, `.com`, `.vbs`, `.wsf`, `.msi`, or `.command`. A file is **binary** when its first 8000 bytes hold a NUL byte or it is not valid UTF-8; binary files have no text view.

Install reads the skill again, refuses with `skill-catalog/changed-since-review` when the tree hash differs from the reviewed one, and otherwise writes those same bytes, with the reviewed executable bits, into staging, renames staging to `<root>/installed/<name>/`, and records the ledger entry last. Installing a name that another source already installed fails with `skill-catalog/name-taken`; installing it again from the same source replaces the copy and keeps its enabled state. Each listed skill carries a state: `absent`, `installed`, `update` (the source holds different files), or `name-taken`.

### Installed skills

The registry serves an installed skill while it is enabled and its managed copy matches the ledger. A skill is **modified** when its directory's file set, any size, executable bit, or SHA-256 differs from the ledger, or it holds a link or another non-regular entry. The check runs at Host start, on every Installed listing, and on every load by an agent; a modified skill leaves the catalog until its files match again, as after a reinstall, or until you remove it. Disabling writes only the ledger, and the files stay. Remove deletes `<root>/installed/<name>/` and the ledger entry and touches no other path; removing a source deletes its clone and refresh record and leaves the skills installed from it.

The Installed listing also reports where a same-name skill wins over an installed one, in the global view or in an agent preset's view, such as `~/.squid/skills/<name>` found by that preset's `skill-filesystem`. The catalog provider sits in the registry's global layer, so a preset's own layer wins outright, and within the global layer rank 450 orders catalog skills after `~/.squid/skills` (400) and before `~/.agents/skills` (500) and bundled skills (600).

### Remote surface

The `skillCatalog` Remote namespace serves `sources`, `addSource`, `removeSource`, `refresh`, `preview`, `installSkill`, `installed`, `view`, `setEnabled`, and `removeSkill`; [`types.ts`](src/types.ts) owns the request and view shapes. Failures are `RemoteError`s with these codes: `skill-catalog/invalid-source`, `source-not-found`, `git-unavailable`, `git-failed` (exit code and the kept output), `git-timeout`, `bundle-not-found`, `invalid-bundle` (reasons), `changed-since-review`, `name-taken` (the installing source), `skill-not-found`, and `path-outside-bundle`, all under the `skill-catalog/` prefix. A malformed source id or skill name fails with `gateway/bad-request`, and a path that is absolute, holds `..`, or leaves the skill fails with `path-outside-bundle`, both before any file access. The Host event `skill-catalog/changed` (no payload) follows each committed change to sources, refresh records, or the ledger, and each new modified flag; the API forwards it to clients.

### Ledger and managed root

The ledger is storage domain `skill_catalog`, version 1, which the shipped JSON backend keeps in `~/.squid/storages/skill_catalog.json`. Table `installed`, keyed by skill name, records the source id, origin (URL, ref, and commit, or folder path), tree hash, per-file size, SHA-256, and executable bit, the description, usage hint, and invocation flags read at install, the install time, and the enabled flag; table `refreshes`, keyed by source id, records the last successful refresh and the last error. A malformed record rejects opening the domain. The managed root holds `sources/<id>/`, `installed/<name>/`, `tmp/`, and `empty-hooks/`; Host start empties `tmp/` and deletes clones whose source is gone.

### Git and network

Git is resolved on the first refresh, not at load; on macOS the `/usr/bin/git` installer stub counts as absent until `xcode-select -p` succeeds. Every command runs with standard input ignored, a `gitTimeoutMs` deadline that terminates the process tree, and these flags: `-c protocol.allow=never`, `-c protocol.<p>.allow=always` for each allowed protocol, an empty `core.hooksPath`, `core.symlinks=false`, and `core.fsmonitor=false`. The environment adds `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`, empty `GIT_ASKPASS` and `SSH_ASKPASS`, `SSH_ASKPASS_REQUIRE=never`, `GIT_LFS_SKIP_SMUDGE=1`, and `LC_ALL=C` to the scrubbed parent environment, so your credential helper and SSH agent keep working without prompts. Only Refresh on a Git source sends a request, to the host in its URL, carrying what your Git configuration sends ([privacy](../../../docs/privacy.md)).

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`SkillCatalogService` is a Typert Remote service that also registers one skill provider, `catalog`, from the host row. Its provider `list` returns the enabled, unmodified ledger entries with metadata from the ledger, so nothing a source changes after install reaches the catalog; its `get` reads every file of the managed copy once, compares the set and each hash with the ledger, and parses the `SKILL.md` body from those same bytes. Each ledger change and each new modified flag calls the registry's `invalidate()` and emits `skill-catalog/changed`.

Operations serialize per key through `KeyedLock`: `source:<id>` for refresh, preview, and source reads, `skill:<name>` for installed-skill operations, and `profile` for source writes; install holds both its source and skill keys, and a read waits for the running change of its key. Clones and installed copies publish by renaming a staging directory; an existing target moves aside first and returns if the commit step fails. Disposal aborts a running Git process, rejects queued calls, waits for running ones, and closes the ledger.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Service, Remote methods, provider, integrity check, shadow check, managed-root lifecycle |
| [`src/source.ts`](src/source.ts) | Source, URL, ref, and path validation; source id assignment |
| [`src/bundle.ts`](src/bundle.ts) | Tree walk, discovery, bundle reasons, file flags, tree hash |
| [`src/git.ts`](src/git.ts) | Git resolution, hardened flags and environment, deadlines, streamed tree listing |
| [`src/storage.ts`](src/storage.ts) | Ledger domain and record validation |
| [`src/publish.ts`](src/publish.ts) | Rename-based publication with restore |
| [`src/lock.ts`](src/lock.ts) | Per-key serialization |
| [`src/types.ts`](src/types.ts) | Remote request, view, and error types |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Skill subsystem reference](../../../docs/subsystems/skills.md) — layers, ranks, and the provider contract the catalog implements.
- [skill package](../skill/README.md) — the registry and the shared `SKILL.md` parser.
- [tool-skill package](../tool-skill/README.md) — how installed skills reach the session catalog and the `skill` tool.
- [ui-settings-skills package](../../client/ui-settings-skills/README.md) — the Skills settings section over this Remote.
- [Spec skill/0001](../../../specs/skill/0001-skill-catalog-sources.md) — acceptance criteria and design decisions.
- [Agent Note](../../../.agents/notes/implemented/feature/2026-12-14-skill-catalog-sources.md) — rationale and rejected alternatives.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through `squid-tool-skill`, which renders each enabled, unmodified installed skill's name and description recorded at install into the session catalog and its verified `SKILL.md` body into the `skill` tool result, while managed paths, sources, and disabled or modified skills stay hidden.

#### KV Cache effect

Each ledger change and each new modified flag invalidates the provider, so the named consumer appends a replacement catalog to the existing request history when the rendered entries change; an update that changes only a skill's body or resources leaves the catalog unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits are current package constraints, not a task backlog.

- **Resource files are checked only with the skill** — the integrity check runs at listing and load; a script, reference, or asset the model reads later through the file or shell tools is read without its own hash check, so an edit between the check and that read reaches the model.
- **Git filter drivers still run** — hooks, submodules, links, LFS downloads, file-system monitors, and transports outside the allowlist are off, but clean and smudge filters configured in your Git still run for paths the cloned repository's `.gitattributes` names.
- **Web-app profile only** — the shipped composition mounts the row in `web-app`, so `headless` and other CLI profiles do not see installed skills.
- **Manual refresh and update** — there is no scheduled refresh, update check, or auto-update, and a source follows a branch, tag, or default branch rather than a pinned commit.
- **No in-app credentials** — private repositories work only through your non-interactive credential helper or SSH agent; a repository that needs a prompt fails instead of asking.
- **Project skills are not shadow-checked** — the shadow check reads the global view and each agent preset's standing scope without a workspace, so a same-name project skill that wins in one workspace is not reported.
- **Invalid skills list one reason** — the Catalog listing shows the first reason; preview and install report all of them.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
