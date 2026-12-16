# 0007 — Rename the product to SQUID

| Field | Value |
| --- | --- |
| Status | approved |
| Area | repository-wide: packages, apps, python, native, vendor, docs, website |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [0001 brand identity](0001-anotherharness-brand-identity.md) (superseded name), [0003 Field Notes](0003-field-notes-visual-language.md), [title source-kind rename record](../../docs/persistence-changes/releases/) |

## Problem

The product is renamed from AnotherHarness to SQUID. The old name is spread across 376 package names, the `ah` command, about 360 `AH_*` environment variables, the `~/.ah` data directory, the Desktop data directory, browser storage keys, CSS custom properties, identifiers, the Python SDK, and the documentation. A partial rename leaves two names in front of users and in the code.

The previous rename (DeepSeek Harness to AnotherHarness) used one search-and-replace pass. It rewrote persisted identifiers and historical schema snapshots, and released Session logs then migrated wrongly until a follow-up fix restored the pre-rename names. This rename must not repeat that failure.

## Goals

- Every current name, identifier, path, and text uses SQUID.
- Existing installations keep their data: the old data directories and browser storage keys move once to the new names.
- Released Session logs, schema snapshots, and committed Session fixtures stay readable and unmodified.
- A gate stops the old name from returning.

## Non-goals

- Renaming persisted identifiers that released Session logs already contain (see Contracts).
- Renaming the GitHub repository. The owner renames it; repository URLs keep the current path until then.
- Publishing packages or choosing the release `appId` value.
- Brand artwork. The owner supplies it separately.

## User-visible behavior

- The command is `squid` (package `@squidharness/squid`). `ah` no longer exists.
- Environment variables use the `SQUID_` prefix, for example `SQUID_HOME`. A set `AH_*` variable is ignored, and startup prints one warning naming each old variable and its replacement.
- User data lives in `~/.squid`. On first start, an existing `~/.ah` is renamed to `~/.squid`.
- The Desktop app is named SQUID. Its data directory moves once from the old product name to the new one before the first window opens.
- Web and Desktop UI preferences stored under `ah.*` keys are copied once to `squid.*` keys.
- `cordis.yml` files that still name `@anotherharness/...` plugins fail at load with an error that names the replacement package.
- The system prompt opener reads `You are an AI agent powered by SQUID.`

## Acceptance criteria

- **AC-1** — Given `~/.ah` exists and `~/.squid` does not, when the harness home is prepared, then `~/.ah` is renamed to `~/.squid`, a marker `.migrated-from-ah` is written in it, and a second preparation changes nothing.
- **AC-2** — Given both `~/.ah` and `~/.squid` exist, when the harness home is prepared, then nothing is moved and one warning names both directories.
- **AC-3** — Given `AH_HOME` or any other `AH_*` variable is set, when the harness starts, then the old value is ignored and the warning names the `SQUID_*` replacement.
- **AC-4** — Given the Desktop data directory exists under the old product name and the new one does not, when Desktop starts, then the directory is renamed before `app.whenReady()` resolves.
- **AC-5** — Given browser storage holds `ah.<key>` and not `squid.<key>`, when the client boots, then `squid.<key>` receives the value; an existing `squid.<key>` is never overwritten.
- **AC-6** — Given a released V3 log whose system prompt was produced by `@anotherharness/ah-system-prompt` or `@deepseek-ai/dsh-system-prompt`, when it migrates to V4, then the prompt is classified as before the rename; a log produced by `@squidharness/squid-system-prompt` is classified the same way.
- **AC-7** — Given a `cordis.yml` that names `@anotherharness/ah-<x>`, when it loads, then loading fails and the error names `@squidharness/squid-<x>`.
- **AC-8** — Given the repository, when `verify-rename-residue` runs, then it fails on any old-name token outside its allowlist, and it passes on the renamed tree.
- **AC-9** — Given the built CLI package, when `squid --version` runs, then it prints the version, and the package declares no `ah` bin.
- **AC-10** — Given a profile moved from `~/.ah` whose `package.json` declares `ah.profile.bundles` with `@anotherharness/*` packages, when the profile loads, then the manifest declares `squid.profile.bundles` with the SQUID package names, `cordis.patch.yml` names the SQUID packages, and a second load changes nothing.

## Contracts

### Name mapping

| Old | New |
| --- | --- |
| `@anotherharness/ah-<x>` | `@squidharness/squid-<x>` |
| `@anotherharness/ah` | `@squidharness/squid` |
| `@anotherharness/<vendor or native>` | `@squidharness/<vendor or native>` |
| `ah` bin, `ah-<tool>` bins | `squid`, `squid-<tool>` |
| `AH_*`, `__AH_*` | `SQUID_*`, `__SQUID_*` |
| `~/.ah` | `~/.squid` |
| `ah.*` storage keys, `ah.*` manifest fields, `Symbol.for('ah.*')` | `squid.*` |
| `--ah-*` CSS properties, `data-ah-*` attributes | `--squid-*`, `data-squid-*` |
| `ahName`, `AhName`, `nameAh` identifiers | `squidName`, `SquidName`, `nameSquid` |
| `ah-*` file and directory names | `squid-*` |
| Python `another-harness-sdk`, `another-harness-runtime-bin`, `another_harness` | `squidharness-sdk`, `squidharness-runtime-bin`, `squidharness` |
| AnotherHarness, Another Harness (text) | SQUID |

The `ah-` package prefix becomes `squid-` rather than disappearing. It separates harness packages from the vendored `cordis-*` and native packages in the same scope, and harness packages such as `ah-cordis-host-runner` would otherwise be indistinguishable from vendor packages.

### Frozen identifiers

These keep their old spelling because released data or committed records contain them:

- The persisted title source kind `ah-session-title-llm` (current Session format V4).
- Plugin identities that released Session logs record in `source.plugin`. Session-format migrations accept the pre-rename identities next to the new ones.
- `docs/persistence-changes/**`: schema snapshots are verified against recorded digests.
- Committed Session fixtures (`*.jsonl`) of non-current generations. Current generations are refreshed by the snapshot refresh lane, not edited by hand.
- `.agents/notes/archived/**` and upgrade guides of released versions, which are frozen records.
- `github.com/henriqqw/AnotherHarness` URLs, until the owner renames the repository.

### Session-log impact

No format version change. New logs record `@squidharness/squid-*` plugin identities. Readers do not branch on plugin identity outside the V0–V3 migrations, which accept both spellings.

## Design

1. A one-time codemod applies the mapping to tracked text files and renames paths, skipping the frozen identifiers, binary files, and base64 payloads. `pnpm-lock.yaml` is regenerated.
2. `@squidharness/squid-home-paths` gains `prepareSquidHome()`, called by the CLI entry after argument parsing (so `--version` and `--help` never touch the home) and before anything reads the home: it performs AC-1/AC-2 under a lock file and reports `AH_*` variables (AC-3).
3. Desktop main migrates its data directory before `whenReady` and before the single-instance lock (AC-4). An installed `ah` command is not migrated: the upgrade guide tells the user to install the `squid` command again from Desktop settings and delete the old file.
4. The client boot copies `ah.*` storage keys (AC-5).
5. `verify-rename-residue` joins the documentation gates (AC-8).

Alternative considered: keeping `@anotherharness` internally and renaming only visible text. Rejected by the owner, who asked for a full rename.

## Risks and mitigations

- **Persisted identifiers renamed by accident.** The codemod skips the frozen list, and `verify-persistence-changes` plus the Session snapshot replay detect any remaining change.
- **Renaming `~/.ah` while a process uses it.** The migration runs before the home is opened and holds a lock; if the rename fails (for example, Windows reports the directory in use), startup stops with an error asking to close running instances. Nothing is deleted.
- **Name collision.** "Squid" is also a widely used caching proxy, whose binary is `squid` on many Linux servers. The owner accepted the collision.

## Rollout

One change, merged alone while other branches wait. The upgrade guide `docs/upgrade-guide/v0.2.1-alpha.2/rename-to-squid/` lists the command, variables, directories, packages, and Python import changes.

## Implementation plan

1. Codemod and path renames; lockfile regeneration.
2. Manual corrections for frozen identifiers and migrations that the codemod cannot express.
3. Home, Desktop, and storage migrations with tests.
4. Residue gate, upgrade guide, documentation pairing records, snapshot refresh.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/util/home-paths/tests/legacy-home-migration.spec.ts` | ☑ |
| AC-2 | `packages/util/home-paths/tests/legacy-home-migration.spec.ts` | ☑ |
| AC-3 | `packages/util/home-paths/tests/legacy-home-migration.spec.ts` | ☑ |
| AC-4 | `apps/desktop/tests/legacy-user-data-migration.spec.ts` | ☑ |
| AC-5 | `packages/client/web/tests/legacy-storage-keys.client.spec.ts` | ☑ |
| AC-6 | `packages/session/session-format-v3-to-v4/tests/sources.spec.ts` | ☑ |
| AC-7 | `packages/boot/app-boot/tests/legacy-plugin-names.spec.ts` | ☑ |
| AC-8 | `scripts/verify-rename-residue.spec.ts` | ☑ |
| AC-9 | `apps/cli/tests/package-bin.spec.ts`, `apps/cli/tests/built-bin.e2e.ts` | ☑ |
| AC-10 | `packages/boot/app-boot/tests/legacy-profile.spec.ts` | ☑ |
