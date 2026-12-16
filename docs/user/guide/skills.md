# Install skills from sources

English | [中文](skills.zh.md)

## Summary

Add a Git repository or a folder as a skill source in **Settings → Skills**, refresh it to list its skills, and install the ones you want after reviewing every file. Agents receive exactly the reviewed files. You can disable, view, or remove an installed skill, and a skill whose files change on disk is withheld until you reinstall or remove it. Only Refresh on a Git source contacts the network.

## Table of Contents

- [Add a source](#add-a-source)
- [Review and install a skill](#review-and-install)
- [Manage installed skills](#manage-installed)
- [Warnings on installed skills](#warnings)
- [Updates and network use](#updates-and-network)
- [Further Exploration](#further-exploration)

<a id="add-a-source"></a>
## Add a source

The shipped Web profile includes the Skills section. Open **Settings → Skills** and choose the **Catalog** tab. In **Add source**, choose **Git repository** and enter the repository URL with an optional branch or tag, or choose **Folder** and enter an absolute folder path; then choose **Add source**.

A Git URL may use `https` or `ssh`, including the `git@host:owner/repo.git` form. A URL that holds a user name or password is refused: private repositories work through your existing Git credential helper or SSH agent, and the app never asks for credentials. The new source shows **Not refreshed**; choose **Refresh** to list its skills. Refresh on a Git source makes a shallow copy of one branch, which needs Git installed; on a folder it reads the folder again.

The source card then lists each skill it found, with its file count and size, and the commit for a Git source. A skill that cannot be installed is listed with its path and the reason, for example a symbolic link inside it or a `SKILL.md` without frontmatter. **Remove source**, in the card's ⋯ menu, asks for confirmation, hides the source, and offers **Undo** for a few seconds; after that it deletes the source and its copy and keeps the skills you installed from it.

<a id="review-and-install"></a>
## Review and install a skill

Choose **Install** on a listed skill. The review lists every file of the skill with its size and SHA-256, marks scripts and binary files, and shows the selected file as plain text, so you read exactly what an agent would receive. Nothing is installed until you choose **Install** in the review.

For example, add a folder that holds `pdf-tools/SKILL.md`, refresh it, and install `pdf-tools`. Then check that the **Installed** tab lists `pdf-tools` and that typing `/` in a conversation offers it.

If the skill's files change while the review is open, the install is refused and the review reopens with the current files. A name another source already installed shows **Name in use**; remove the installed skill first to install the other one.

<a id="manage-installed"></a>
## Manage installed skills

The **Installed** tab lists each installed skill with its source, commit, and install time. Turn the **Enable** switch off to hide a skill from agents and from the `/` list while keeping its files; turn it on to bring it back. **View** shows the installed files as plain text with their sizes and hashes. **Remove**, in the skill's ⋯ menu, asks for confirmation, hides the skill, and offers **Undo** for a few seconds; after that it deletes only the installed copy. The search field filters the open tab by name and description.

Installed skills are copies managed by the app. To change one, copy it into `~/.squid/skills`, your own skills folder, and edit it there.

<a id="warnings"></a>
## Warnings on installed skills

**Modified on disk** means a file of the installed copy was changed, added, or deleted, or a link appeared. The skill is withheld from agents until its files match the review again: reinstall it from its source, or remove it.

A shadow line means another skill with the same name wins in the named view: **every agent** for skills every agent sees, or an agent preset's name, for example a skill in `~/.squid/skills` found by that preset. To use the installed skill in that view, remove or rename the other skill.

<a id="updates-and-network"></a>
## Updates and network use

Skills never update on their own. Refresh a source to see its current files; a skill whose source files differ from the installed copy shows **Update**, which opens a new review, and installing it keeps the skill's enabled state.

Only Refresh on a Git source sends a request, to the host in that source's URL, through your Git. Adding a source, reviewing, installing, and folder sources send nothing, as the [privacy reference](../../privacy.md) states.

Installed skills are available in the Web UI; the `headless` and other CLI profiles do not load them.

<a id="further-exploration"></a>
## Further Exploration

- [Skill catalog reference](../../../packages/skill/skill-catalog/README.md) documents source rules, limits, integrity checks, and Git hardening.
- [Skills section reference](../../../packages/client/ui-settings-skills/README.md) describes the settings page.
- [Skill subsystem reference](../../subsystems/skills.md) explains how skills reach agents.

## Dev Note

None.
