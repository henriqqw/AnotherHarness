---
description: "The Connectors section of the squid web client's Settings: connect GitHub through the GitHub CLI so the agent can commit, push, and open pull requests from chat."
kind: "package-reference"
---

# @squidharness/squid-client-ui-settings-connectors

English | [中文](README.zh.md)

## Summary

Open **Settings → Connectors**, after Plugins, to connect the accounts the agent uses from chat. The page lists one card per connector; GitHub is the first. Connect signs the GitHub CLI in with a one-time code, Use a token signs it in with a personal access token, and Disconnect signs it out. Once connected, the agent can commit, push, open pull requests, and read issues with that account. The same card is the GitHub entry of the Plugins page. The section exists while the Host serves the `githubConnector` Remote namespace.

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

The GitHub card reads its status each time it opens and shows one status line: **Connected as @login**, **Not connected**, or **GitHub CLI not found**, the last with an **Install GitHub CLI** link and **Check again**.

- **Connect** asks GitHub for a one-time code and shows it in a large block with **Copy**, an **Open github.com/login/device** link, and a waiting line. After the user enters the code on GitHub and authorizes it, the card shows the account. **Cancel** stops the sign-in; an expired or refused code shows why.
- **Use a token** opens a password field. **Create a token** opens GitHub's token page with the needed scopes already selected; **Save** hands the token to the Host, which gives it to the GitHub CLI. The page keeps no copy.
- When connected, the card lists what the agent can do, and **Disconnect** asks for a confirmation before signing out.

The Plugins page shows the same status line on the GitHub entry and the same card on its page. The [Connect GitHub guide](../../../docs/user/guide/connect-github.md) walks through both sign-in paths.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Host half is an empty `apply`, present only so the package holds a Loader row. The browser half injects `remote.githubConnector`, so it activates only while the Host serves that namespace. It registers `ConnectorsSection` into the `settings.section` slot at order 16 in the Extensions group, with a `github` search row whose keywords include git, token, and push, and `GitHubPluginItem` into the Plugins page's `plugins.item` slot as `github`. Both inject one `GitHubConnectorController`.

The controller reads `githubConnector.status` only after a card mounts, keeps one read in flight and one queued, and rereads on the forwarded `github-connector/changed` event and on `connection/reset` once loaded, so nothing runs `gh` on the Host before the user opens a page. A browser sign-in consumes the `beginBrowserLogin` stream with its own abort signal: Cancel or a new Connect aborts it, which stops `gh` on the Host. A pasted token goes straight to `connectWithToken` and never enters the snapshot.

The card uses the `SettingsPage`, `SettingsCard`, `Button`, `Input`, `StateDot`, and `PixelSpinner` primitives and the `IconGitHubMedium` glyph; the Plugins page draws the `PluginArtworkGitHub` mark. External links are plain anchors with `target="_blank"` and `rel="noreferrer"`, so nothing opens until the user clicks.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [github-connector](../../api/github-connector/README.md) — the Host namespace this page reads and the bundled `github` skill.
- [ui-settings](../ui-settings/README.md) — the Settings shell and its `settings.section` slot.
- [ui-plugin-manager](../ui-plugin-manager/README.md) — the Plugins page and its `plugins.item` slot.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package is a browser-side settings surface that registers no model surface.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **GitHub only** — the page lists one connector; others join the internal list as their Host namespaces arrive.
- **One account on github.com** — the card shows the CLI's active account; Enterprise hosts and account switching are out of scope (spec client/0015).

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
