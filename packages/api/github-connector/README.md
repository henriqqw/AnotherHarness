---
description: "Host Remote owner of the GitHub connector: signs the GitHub CLI in and out of github.com, sets Git up to use it, and offers the bundled github skill while an account is connected."
kind: "package-reference"
---
# GitHub Connector

English | [中文](README.zh.md)

## Summary

`@squidharness/squid-api-github-connector` serves the `githubConnector` Remote namespace that **Settings → Connectors → GitHub** uses. It signs the official GitHub CLI (`gh`) in to github.com with a browser device code or a pasted token, runs `gh auth setup-git` so `git` authenticates through the CLI, and signs it out again. The token stays in the CLI's own credential store, so the agent pushes and opens pull requests from chat through `git` and `gh` without any token entering its environment. While an account is connected, the package offers a bundled `github` skill that tells the model how to do that work.

## Table of Contents

- [Use this package](#use-this-package)
- [Configuration](#configuration)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the package as a Loader entry in a profile that serves the Web UI, next to the [`ui-settings-connectors`](../../client/ui-settings-connectors/README.md) page; the `web-app` bundle does both. The entry injects `subprocess`, so it runs only where the Host may start programs. The [Connect GitHub guide](../../../docs/user/guide/connect-github.md) walks through the user side.

The namespace has four methods:

- `status()` reports whether the CLI is installed, its version, the signed-in account (login and Git protocol) or none, and the scopes a sign-in requests. It runs only local commands, `gh --version` and `gh config get`, so opening the page contacts nobody.
- `beginBrowserLogin()` is a stream. It starts `gh auth login --web`, yields the one-time code and the github.com device URL, then yields `connected` with the account or `failed` with a reason: `cli-missing`, `login-failed`, `git-setup-failed`, or `timeout`. Disposing the stream stops `gh`, and a new sign-in stops the previous one.
- `connectWithToken(token)` passes the token to `gh auth login --with-token` on standard input and returns the new status. It fails with `github/cli-missing`, `github/login-failed`, or `github/git-setup-failed`; an empty or oversized token is `gateway/bad-request`.
- `disconnect()` runs `gh auth logout` for the signed-in account and returns the new status, or fails with `github/logout-failed`.

A sign-in or sign-out that changed the account emits `github-connector/changed`, which the Web UI receives through the forwarded-event allowlist.

-----

<a id="configuration"></a>
## Configuration

| Field | Default | Meaning |
|---|---|---|
| `command` | `gh` | GitHub CLI executable: a bare name looked up on PATH, or an absolute path. |
| `timeoutMs` | `30000` | Deadline of one status, token sign-in, or sign-out command. |
| `loginTimeoutMs` | `900000` | Longest a browser sign-in waits for the user; GitHub device codes expire after 15 minutes. |
| `loginScopes` | `repo`, `read:org`, `workflow` | OAuth scopes a browser sign-in requests and a pasted token needs. |
| `stateFile` | unset | Absolute file recording a connected account; the `github` skill is offered while it exists. The `web-app` bundle sets `github-connector.json` in the SQUID home. |

The generated [configuration catalog](../../../docs/config-catalog.md) is the exhaustive source for accepted fields and their JSDoc.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`GitHubConnector` is a `TypertRemoteService` keyed `githubConnector`. Every `gh` command goes through the `subprocess` service, which resolves the executable, runs it in the home directory with no shell, and removes key, token, secret, and password variables from its environment, so a `GH_TOKEN` in the Host environment is ignored and the CLI's own store is the only credential. Each command also sets `GH_PROMPT_DISABLED` and turns off update notices, spinners, colour, and telemetry. With prompts disabled, `gh auth login --web` prints the code and the device URL instead of opening a browser; the browser opens only when the user follows the link in Settings.

A failure message is the last line `gh` printed, with the submitted token and anything shaped like a GitHub token replaced by `[redacted]`, so neither errors nor logs carry a credential. Sign-out passes `--user`, and falls back to the plain command on CLI versions without that flag.

The skill provider registers through the optional `skills` service. It lists the `github` skill only while `stateFile` exists; `status()`, sign-in, and sign-out create or delete that file and invalidate the catalog. Profiles without the file, including isolated test homes, never see the skill.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ui-settings-connectors](../../client/ui-settings-connectors/README.md) — the Settings page that calls this namespace.
- [subprocess](../../subprocess/subprocess/README.md) — the process seam every `gh` command runs through.
- [skill](../../skill/skill/README.md) — the registry the `github` skill provider joins.
- [Connect GitHub](../../../docs/user/guide/connect-github.md) — the user guide.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through `squid-tool-skill`, which renders the bundled `github` skill's name and description into the session catalog while a GitHub account is connected, and its body into the `skill` tool result: check `gh auth status`, commit only the requested paths, push the branch, open the pull request with `gh pr create`, and send the user to Settings → Connectors when the CLI is signed out.

#### KV Cache effect

Connecting or disconnecting invalidates the provider, so the named consumer appends a replacement catalog to the existing request history; status reads that find the same state change nothing.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **github.com only** — the connector signs in to github.com; GitHub Enterprise hosts are not offered.
- **One account** — the card shows the CLI's active account; switching between several signed-in accounts stays with `gh auth switch`.
- **Requested scopes, not granted ones** — `status()` reports the configured scopes, because reading the granted scopes needs a network call.
- **Installs nothing** — when `gh` is missing the page links to the installers; the connector never downloads the CLI.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
