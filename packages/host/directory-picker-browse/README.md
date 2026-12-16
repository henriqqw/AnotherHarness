---
description: "In-app browsing backend of the directory-picker seam: one-level directory listing and child-directory creation for the web GUI host, serving remote clients too."
kind: "package-reference"
---

# @squidharness/squid-host-directory-picker-browse

English | [中文](README.zh.md)

## Summary

Users who cannot reach an OS chooser still pick a workspace directory through `squid-host-directory-picker-browse`: it provides one-level directory listing and child-directory creation over Node's standard library, and nothing renders on the host display — so it serves the remote clients the native backend cannot reach. Listings return directories only, name-sorted, with symlink-to-directory following and a host-owned `hidden` flag; creation is non-recursive and validates a single path segment. One composition row also fills the workspace flow's directory holes with the in-app **Select Workspace Directory** dialog.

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

Compose this backend when a workspace directory must be chosen without an OS chooser — remote browsers, SSH-forwarded sessions, or unattended hosts. The workspace flow drives `directoryPicker/list`, `directoryPicker/places`, and `directoryPicker/createDirectory`; all three answer from the host filesystem.

### Listing a directory

`list(path?)` returns one directory level: name-sorted child directories with their absolute paths, a `hidden` flag (dot-prefixed on POSIX), a `home` anchor, and `crumbs` — the root-to-target ancestor chain where every crumb is a jump target and the root is labeled by its full path. An absent path lists the host account's home directory. One call returns at most `maxEntries` rows (config, default 1,000 — the bound GitHub's web UI applies to directory listings), and a cut level reports `truncated: true` so the client can say the level is incomplete. Symlinks to directories are followed; broken and cyclic links are skipped.

`list` first translates the typed forms the host can reach: on Windows, `/mnt/<letter>/…` becomes the drive path and any other POSIX path opens in the default WSL distribution as `\\wsl.localhost\<distro>\…`; inside WSL, `C:\…` becomes its automount path and `\\wsl.localhost\<this distro>\…` becomes `/…`. A form the host cannot reach (another distribution from inside WSL, a Windows path on macOS or Linux, a POSIX path on a Windows host without WSL) fails as `directory-unreachable` with a `reason`. A level that does not answer within `listTimeoutMs` fails the same way with reason `timeout`.

### Discovering places

`places()` lists the roots the dialog's sidebar offers, with the host kind (`windows`, `wsl`, `macos`, `linux`). Windows: home, Desktop, Documents, and Downloads (Win32 known folders), every drive letter (`GetLogicalDrives`/`GetDriveTypeW`), and each WSL distribution from `wsl.exe -l`, the default first, a stopped one marked `stopped`, Docker Desktop's utility distributions left out. WSL: home and its XDG folders, the Windows drives from `/proc/mounts`, and the current distribution's root. macOS: home, `/`, and `/Volumes/*`. Linux: home, `/`, and the mounts under `/media/<user>`, `/run/media/<user>`, and `/mnt`.

Discovery stays local and never starts anything: local drives get a `stat` probe under `probeTimeoutMs` (a dead one is `unavailable`), while network drives, mounted volumes, and distribution file systems are listed `unchecked` without being touched. Each step degrades to fewer places on failure or timeout. `discoverPlaces: false` answers the home directory only and runs no command or probe.

### Creating a directory

`createDirectory(path, name)` creates one child directory under an existing parent. It is non-recursive — a missing parent is a real failure, not a level to invent — and rejects anything but a single non-blank path segment (`name` must not contain separators and must not be `.` or `..`).

### Observable failures

Both primitives refuse a path that is not fully qualified — relative forms, and on Windows the rooted drive-less forms (`\foo`, `/foo`) and incomplete UNC prefixes that `isAbsolute` accepts — with `directory-unreadable` or `directory-create-failed`, instead of resolving it under the host process working directory. Creation of an existing child answers `directory-exists`. A path the host cannot reach, or a listing past `listTimeoutMs`, answers `directory-unreachable` with its `reason`. A caller's `AbortSignal` stops an in-flight scan, so a disconnect or timeout does not leave the scan outliving the caller.

### Configuration

| Field | Default | Meaning |
|---|---|---|
| `maxEntries` | `1,000` | Complete-result bound of one listing level; hidden rows count toward it |
| `discoverPlaces` | `true` | Whether `places` discovers drives, volumes, and distributions; `false` answers home only |
| `probeTimeoutMs` | `3,000` | Bound on each discovery step (a `wsl.exe` command, a drive probe); at least 100 |
| `listTimeoutMs` | `15,000` | Bound on one listing before it fails as unreachable; at least 1,000 |

The generated [configuration catalog](../../../docs/config-catalog.md#squidharnesssquid-host-directory-picker-browse) is the exhaustive source for every accepted field and its JSDoc.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The backend streams one directory level through a bounded name-sorted window so memory stays O(maxEntries) no matter how many children the directory holds: a cut level keeps the name-sorted head, hidden rows count against the bound, only windowed candidates are probed, and the level reports `truncated: true`. Window insertion is binary with an O(1) full-window tail rejection, so an oversized level costs O(1) per candidate past the head instead of a window scan.

### The fully-qualified fence

`fullyQualified` rejects any path that does not name one fixed filesystem location regardless of process state: POSIX-absolute on POSIX; on Windows only drive-qualified (`C:\…`) or complete UNC (`\\server\share…`) forms. Rooted drive-less forms and incomplete UNC prefixes pass `isAbsolute` yet still resolve against the process's current drive, so the backend refuses them rather than rebasing a wire value.

### Abort and probing

Every filesystem await races the caller's signal (`raceAbort`), so a stalled network filesystem cannot keep a departed caller's request alive; an abandoned read's late settlement is swallowed. Symlink enterability is decided by a `stat` probe — failure means not enterable — and a windowed broken symlink is not backfilled from beyond the window, because an eviction already marked the level truncated.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `BrowseDirectoryPicker` service: listing, creation, bounded window, error mapping, listing timeout |
| [`src/host-path.ts`](src/host-path.ts) | Pure translation of typed path forms per host kind |
| [`src/places.ts`](src/places.ts) | Host classification and bounded per-host root discovery over injected operations |
| [`src/wsl.ts`](src/wsl.ts) | Parsers for `wsl.exe` lists, `/proc/mounts` drvfs entries, and the `/etc/wsl.conf` automount root |
| [`src/win32-places.ts`](src/win32-places.ts) | Lazily loaded koffi reads of drive types and known folders |
| [`src/discovery-deps.ts`](src/discovery-deps.ts) | The real filesystem, command, and Win32 operations discovery runs |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these when the backend contract is not enough: the seam definition first, then the decision record and the native alternative.

- [Directory-picker seam](../directory-picker/README.md) — the `browse` capability contract and the typed error vocabulary.
- [Directory-picker capability seam decision](../../../.agents/notes/archived/architecture/2026-07-28-directory-picker-capability-seam.md) — the policy decisions behind listing and creation.
- [Native backend](../directory-picker-native/README.md) — the OS-chooser alternative for local operators.
- [Adaptive chooser](../directory-picker-auto/README.md) — boot-time resolution between the two backends.
- [Generated configuration catalog](../../../docs/config-catalog.md#squidharnesssquid-host-directory-picker-browse) — every accepted config field and its source declaration.

-----

<a id="model-experience"></a>
## Model Experience

None, as the GUI-host picking backend registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define where the browse interaction is incomplete or intentionally unscoped. They are current package constraints, not a task backlog.

- **Windows hidden attribute is not read** — Node dirents do not expose `FILE_ATTRIBUTE_HIDDEN`, so `hidden` means dot-prefixed on every platform until a native probe is worth its cost.
- **One distribution from inside WSL** — a WSL host reaches only its own distribution and the Windows drives; other distributions need the Windows host.
- **Removable media are probed** — a removable or optical drive gets the same bounded `stat` as a fixed one, so an empty card reader shows `unavailable`.
- **Whole-filesystem scope** — there is no per-deployment browse-root restriction; `workspace.create` accepts arbitrary paths, so a root here would be UX scoping rather than a security boundary.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
