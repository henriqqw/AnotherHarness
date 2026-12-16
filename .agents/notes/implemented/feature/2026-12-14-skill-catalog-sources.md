# Agent Note: Skill catalog from user-added sources

Status: implemented

English | [中文](2026-12-14-skill-catalog-sources.zh.md)

## Problem

Users want skills that other people wrote, from a team repository or a shared folder. Copying them into `~/.squid/skills` by hand mixes them with the user's own skills, records nothing about their origin, and lets any later edit reach the model unseen. A skill body enters model context as trusted instructions, and its scripts run through the agent's shell tools, so the content needs a review before an agent sees it. Git itself can run code during a clone through hooks, transports, submodules, and filters. The registry already merged providers across layers; what was missing was a reviewed install path and a guarantee that agents keep receiving the reviewed bytes.

## Decision

[`squid-skill-catalog`](../../../../packages/skill/skill-catalog/README.md) is a Host service with the `skillCatalog` Remote namespace, mounted in the `web-app` profile, and [`squid-client-ui-settings-skills`](../../../../packages/client/ui-settings-skills/README.md) is its Settings section. [Spec skill/0001](../../../../specs/skill/0001-skill-catalog-sources.md) owns the acceptance criteria and the full contract; this note keeps the decisions that shape it.

- **A review gates every install.** `preview` returns each file's size, SHA-256, executable bit, and script and binary flags, plus a tree hash over the sorted `[path, executable, sha256]` triples. `installSkill` reads the skill again, refuses `skill-catalog/changed-since-review` on a different hash, and writes exactly the bytes it hashed. An update is a new review; nothing refreshes or updates on its own.
- **Installed copies live in a managed root**, `squidHomePath('skill-catalog')`, apart from `~/.squid/skills`, which stays the user's authoring folder. The ledger, storage domain `skill_catalog`, records origin, commit, tree hash, and per-file hashes, and Remove deletes only `<root>/installed/<name>/` and its entry.
- **Agents receive only verified bytes.** The provider `catalog` registers in the registry's global layer at rank 450 and advertises metadata from the ledger, so a source's later changes never reach the catalog. Every load rehashes the managed copy, and a mismatch flags the skill modified and withholds it until its files match the ledger again or the user removes it. The flag is recomputed at each check rather than persisted.
- **Only Refresh on a Git source runs Git**, resolved on first use. Each call allows only the configured transports, points `core.hooksPath` at an empty directory, disables symlinks, fsmonitor, submodules, LFS downloads, and every prompt, and runs under a per-command deadline. The user's credential helper and SSH agent keep working, so private repositories need no in-app credentials.
- **Sources live in the profile patch.** `addSource` and `removeSource` write the volatile `sources` field through the settings service, so the composition stays the one source of configuration; an entry refused by the URL, ref, or path rules fails the row at load.
- **The SKILL.md parser moved into `squid-skill`** as `parseSkillMarkdown`, shared with `skill-filesystem`, so both providers accept the same files.
- **Remote methods are named `installSkill` and `removeSkill`.** The browser's Remote namespace service reserves `install`, `remove`, `has`, and its other members, and a contribution that uses one of those names fails to mount, which takes down every client plugin that waits on `squid-api-remotes`.
- **The client shows source text, never rendered Markdown,** so the review shows what the model receives. The section rereads on `skill-catalog/changed`, and `ui-skill` clears its per-Session `/` cache on the same event.

## Alternatives considered

**Install into `~/.squid/skills`.** The preset `skill-filesystem` rows already scan that folder, with no enable flag, so a disable would need a second mechanism; Remove there could delete files the user wrote; and a managed copy mixed with authored skills cannot be integrity-checked without flagging the user's own edits.

**A Git library such as isomorphic-git.** The repository has none, and private repositories would need credentials entered in the app. Running the user's Git with prompts disabled reuses the credentials they already configured.

**Enable and disable through the frontmatter invocation flags.** Those flags edit reviewed files, which the integrity check would then flag, and they control how a skill is invoked rather than whether agents see it.

**Methods on the Session-addressed `skills` namespace.** The catalog is Host-wide and acts outside any Session, so a Session address would be meaningless for every method.

**Persist the modified flag.** A stored flag can go stale when the user restores the files by hand; recomputing it at start, listing, and load keeps the flag equal to the files' state.

**Remote methods named `install` and `remove`.** They read naturally beside `addSource`, but they collide with the client namespace service's own members; `installSkill` and `removeSkill` pair with `addSource` and `removeSource`.

## Consequences

The user reviews once and is protected afterwards: agents receive only reviewed bytes, a tampered copy is withheld instead of loaded, and nothing contacts the network except a Refresh the user clicks. The cost is a second copy of each installed skill beside its source clone, a manual refresh for every update, and a review per update.

Some gaps remain by design and are listed in the package README: resource files read later through the file or shell tools have no hash check of their own, Git clean and smudge filters configured by the user still run during a clone, the shadow check reads the global and preset views without a workspace, and only the `web-app` profile mounts the catalog.

## Testing

Host tests in `packages/skill/skill-catalog/tests/` name each acceptance criterion: source validation, a spawn spy proving that only Refresh on a Git source runs Git, refreshes of real local repositories, install and update, the provider, removal, name conflicts and shadows, integrity, and bundle safety. Client tests cover the review, the Installed and Catalog tabs, search, the controller, and registration, and `ui-skill` tests the cache clearing. The built-artifact test in `packages/api/remotes/tests/built-lib.e2e.ts` mounts every Remote contribution and catches reserved method names. The session snapshot `snapshots/session/skill-catalog-load/` seeds an enabled, a disabled, and a modified skill and records a Session that lists and loads only the enabled one; `apps/web/tests/skills-settings.e2e.ts` drives the section from adding a folder through removal.
