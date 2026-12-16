---
kind: upgrade-guide
description: "AnotherHarness is renamed SQUID: the ah command, AH_* variables, ~/.ah, @anotherharness packages, and the Python package all change name."
---

# AnotherHarness is renamed SQUID

English | [中文](guide.zh.md)

## Change

The product, its command, and its packages are renamed. Everyone who runs the CLI, Desktop, Web, or the SDKs is affected.

| Before | After |
| --- | --- |
| `ah` command | `squid` |
| `AH_*` environment variables | `SQUID_*`; `AH_*` values are ignored with a warning |
| `~/.ah` | `~/.squid`, moved automatically on first start |
| Desktop data under `AnotherHarness` | data under `SQUID`, moved automatically on first start |
| `@anotherharness/ah-<name>`, `@anotherharness/ah` | `@squidharness/squid-<name>`, `@squidharness/squid` |
| other `@anotherharness/<name>` packages | `@squidharness/<name>` |
| Python `another-harness-sdk`, `import another_harness` | `squidharness-sdk`, `import squidharness` |
| Web and Desktop UI preferences under `ah.*` keys | copied once to `squid.*` keys |

Session logs keep working: released logs are read unchanged, and new logs record the new plugin names.

## Migration

1. Close every running AnotherHarness process, then start SQUID once. It renames `~/.ah` to `~/.squid` and Desktop's data directory, and prints what it moved. When both `~/.ah` and `~/.squid` already exist, nothing moves: merge them by hand, then delete `~/.ah`.
2. Rename exported variables in shell profiles, `.env` files, and CI, for example `AH_HOME` to `SQUID_HOME`. Start-up prints one `ignoring AH_…` line for each variable still set.
3. In `cordis.yml`, patch, and overlay files under `~/.squid`, replace `@anotherharness/ah-` with `@squidharness/squid-`, `@anotherharness/ah` with `@squidharness/squid`, and other `@anotherharness/` names with `@squidharness/`. Loading names every row that still uses the old scope.
4. Replace `ah` with `squid` in scripts and aliases. If Desktop installed the `ah` command, install the command again from Desktop settings and delete the old `ah` file from its install directory.
5. Python: `pip uninstall another-harness-sdk`, `pip install squidharness-sdk`, and change `import another_harness` to `import squidharness`.
6. Confirm with `squid --version`, and check that start-up prints no `ignoring AH_…` line.
