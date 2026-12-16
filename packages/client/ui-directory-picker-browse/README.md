---
description: "In-app directory-browsing surface: the explorer-style Select Workspace Directory dialog that fills workspace directory flows; for users and maintainers of the Web picking experience."
kind: "package-reference"
---

# @squidharness/squid-client-ui-directory-picker-browse

English | [中文](README.zh.md)

## Summary

This package provides the in-app directory-browsing surface for the Web GUI: a Select Workspace Directory dialog that lists, navigates, and creates folders through the local Host, with no operating-system chooser involved. It fills the two directory-flow slots declared by `ui-workspace`, composing the client side of the browse picking interaction in one cordis.yml row. Choose it when the browser is remote or in-process and no local OS chooser exists; local deployments may prefer the [`-native`](../ui-directory-picker-native/README.md) surface.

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

Mount this plugin alongside `ui-workspace` and the host backend [`squid-host-directory-picker-browse`](../../host/directory-picker-browse/README.md); one cordis.yml row then composes the whole browse picking interaction. When a workspace flow opens a directory request, the user sees the in-app dialog, laid out like a desktop file explorer: a toolbar with Back, Forward, Up, the path bar, and a filter field; a sidebar of places (home folders, drives and volumes, WSL distributions, and the five most recent workspaces); and one folder list.

### Navigating and creating

Single click selects a folder, double click or Enter enters it, and **Open** or Ctrl/Cmd+Enter picks the selection, else the current folder. Back, Forward, and Up (Alt+Left, Alt+Right, Alt+Up) walk one history that starts empty on each open; Backspace goes up. Clicking the path bar, its pencil, or pressing Ctrl/Cmd+L turns it into a field that accepts Windows, POSIX, `\\wsl.localhost\<distro>\…`, and `/mnt/<letter>/…` paths, which the Host translates. Typing in the list moves into the filter, a case-insensitive substring match whose first hit becomes the selection; a dot-led filter also finds hidden folders, which otherwise stay hidden until the footer toggle reveals them. **New folder** creates in the current folder and selects the result. The dialog opens where it last closed in this page, else beside the most recently updated workspace, else at home. A place that times out stays marked unavailable until it lists again. Confirming a directory is the picked path; dismissing the dialog is the cancellation.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The dialog is an 820×540 explorer view (clamped on short or narrow viewports; below 560 px of width the sidebar hides), driven by the host `listDirectory`, `listPlaces`, and `createDirectory` primitives through `ctx.uiWorkspace`. Every navigation lists its target before swapping the view, so a failure leaves the current folder standing. The folder list is a listbox driven by `aria-activedescendant`. Folder icons are tinted by well-known names (`src`, `tests`, `docs`, `node_modules`, `.git`, …), and each place kind has its own glyph; this artwork lives in the package and awaits designer review. Both registrations install as one transactional effect through nested `ctx.slots.inject()` calls, because either declaring entry may activate later or replace its declaration; the dialog's copy lives in this package's own locale namespace so the two dictionaries land as a unit. Browse failures stay inside the dialog's own alert surfaces, so this occupant never drives the owner's `onError` arm. The node half is an empty `apply` that keeps the plugin on the host roster.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the picking surface is not enough. They move from the browser half to the host backend and the slots it fills.

- [squid-host-directory-picker-browse](../../host/directory-picker-browse/README.md) — the directory-listing backend this surface drives.
- [ui-workspace](../ui-workspace/README.md) — declares the directory-flow slots and owns the picking conversation.
- [ui-directory-picker-native](../ui-directory-picker-native/README.md) — the native OS-chooser alternative for local deployments.
- [Web client architecture](../../../docs/subsystems/web-client.md) — how browser plugin rows load and register slots.

-----

<a id="model-experience"></a>
## Model Experience

None, as the directory browser is browser chrome; nothing here reaches a model request.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define the current browse surface. They are current package constraints, not a general file-browser comparison or a task backlog.

- **No recursive search, no multi-select, and no rename or delete** — the dialog lists and creates directories; the filter narrows only the current folder.
- **Hidden-entry filtering is client-side** — the Host always lists hidden entries and flags them, so the toggle changes only what the dialog renders.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
