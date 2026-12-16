---
description: "The Skills section of the squid web client's Settings: installed skills with their enable switch, integrity and shadow warnings, the skill sources the user adds, and the file-by-file review before each install."
kind: "package-reference"
---

# @squidharness/squid-client-ui-settings-skills

English | [中文](README.zh.md)

## Summary

Open **Settings → Skills** to manage skills installed from sources: enable or disable each one, view its files, or remove it, and see when one is modified on disk or overridden by another skill. The Catalog tab adds a Git repository or a folder as a source, refreshes it, and installs a skill after a review that lists every file with its size and hash. Search narrows either tab. The section exists while the Host serves the skill catalog.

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

The **Skills** entry sits in Settings after Agent presets and opens on the **Installed** tab; the [Skills guide](../../../docs/user/guide/skills.md) walks through a first install. Every action calls the [`skill-catalog`](../../skill/skill-catalog/README.md) Remote, the section rereads its lists after each action and on the Host's `skill-catalog/changed` event, and a control stays disabled while its action runs.

### Installed tab

Each row shows the skill's name and description, where it came from with the commit and install time, and an **Enable** switch. A **Source removed** tag marks a skill whose source was removed; the skill stays installed. A **Modified on disk** alert names the changed paths and says the skill is withheld from agents until it is reinstalled or removed. A shadow line names the source and view of a same-name skill that wins over this one, where **every agent** stands for the global view and any other view is an agent preset id. **View** opens the skill's files. **Remove**, in the row's ⋯ menu, asks for confirmation and then hides the skill behind an **Undo** toast; the installed copy is deleted when the toast ends, when you leave the page, or when Settings closes, and **Undo** deletes nothing.

### Catalog tab

The **Add source** form takes a Git repository URL with an optional branch or tag, or an absolute folder path; a refused source shows its reason under the form, such as a user name or password in the URL. Each source card shows its location, **Not refreshed** or the last refresh time and commit, **Refresh**, and **Remove source** in its ⋯ menu, which asks for confirmation, keeps the skills installed from it, and offers the same **Undo** toast before the source is deleted. A failed refresh shows Git's error on the card while the previous listing stays. Each listed skill shows its file count and size and one action: **Install**, **Update** when the source holds different files, an **Installed** tag, or a **Name in use** tag when another source installed that name. Skills that cannot be installed are listed with their path and reason.

### Review and file view

**Install** and **Update** open a review titled with the skill name and the source and commit it comes from; nothing is installed until **Install** in the review. The review lists every file with its size, SHA-256, and a **Script** or **Binary** tag, and the selected file shows as source text, never rendered, so the review shows the bytes an agent would receive; a binary file shows a note instead. If the skill changed after the review opened, the Host refuses the install and the review reopens with the current files and a warning. **View** on an installed skill shows the same file list and source text for the installed copy.

### Search

The search field filters the open tab with `rankByName` over each skill's name and description: prefix matches first, then closer matches. On the Catalog tab, sources without a matching skill are hidden while a query is typed.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The browser half injects `remote.skillCatalog`, so the section registers only while the Host serves the namespace, and registers `settings.section` id `skills` at order 25 with the `settings.skills` locale namespace (en, zh). `SkillsController` owns one snapshot store with the load status, sources, installed skills, pending action keys, the last refusal, the open review, and the open viewer; the slot's `inject` hands the store and the controller's actions to `SkillsSection`. Loads coalesce, and a reload is requested on `skill-catalog/changed` and `connection/reset` only after the section first loaded. Review and viewer replies carry a request counter, so a reply for a closed or replaced dialog is dropped.

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Slot registration, locale registration, event subscriptions |
| [`src/client/skills-store.ts`](src/client/skills-store.ts) | Controller, loads, actions, review and viewer state |
| [`src/client/SkillsSection.tsx`](src/client/SkillsSection.tsx) | Page, tabs, search, alerts, deferred removals and their undo toast |
| [`src/client/InstalledTab.tsx`](src/client/InstalledTab.tsx) | Installed rows |
| [`src/client/CatalogTab.tsx`](src/client/CatalogTab.tsx) | Add source form, source cards, listed skills |
| [`src/client/dialogs.tsx`](src/client/dialogs.tsx) | Review and viewer dialogs |
| [`src/client/text.ts`](src/client/text.ts) | Refusal and error wording, locations, sizes, times |
| [`src/client/locales.ts`](src/client/locales.ts) | English and Chinese copy |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [skill-catalog package](../../skill/skill-catalog/README.md) — sources, review, install, integrity, and the Remote this section calls.
- [ui-settings package](../ui-settings/README.md) — the Settings shell and its `settings.section` slot.
- [ui-primitives package](../ui-primitives/README.md) — the dialogs, tabs, switch, and `rankByName` the section uses.
- [ui-skill package](../ui-skill/README.md) — the composer's `/` list, which follows enabled and disabled skills.
- [Skills guide](../../../docs/user/guide/skills.md) — the user walkthrough.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package is a browser-side settings surface; the skills it installs reach agents through `squid-skill-catalog`.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Source text only** — the review and the viewer never render Markdown or images; a binary file shows its size and hash without a preview.
- **Whole-file views** — selecting a file loads its complete text, up to the catalog's `maxSkillBytes`, into one block without paging.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
