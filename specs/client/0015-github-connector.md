# 0015 — GitHub connector

| Field | Value |
| --- | --- |
| Status | approved |
| Area | client, api |
| Owner | henriqqw |
| Created | 2026-12-16 |
| Related | [0004 settings redesign](0004-settings-redesign.md), [0005 retro terminal identity](0005-retro-terminal-identity.md), [0002 plugin icon style](0002-plugin-icon-style.md) |

## Problem

The agent already runs `git` and `gh` through the shell tool, but whether a push or a pull request works depends on whether the user set up GitHub credentials in a terminal beforehand. A user who has not sees an authentication error in the middle of a task, and the usual fix, pasting a token into the chat, puts a credential into the transcript. There is no place in SQUID to see whether GitHub is connected or to connect it.

## Goals

- A **Connectors** page in Settings with one card per account the agent can use; GitHub first.
- Connect GitHub in a few clicks with a browser device code, or with a pasted personal access token.
- Disconnect from the same card.
- Once connected, the agent's own `git push`, `gh pr create`, and `gh issue view` work from chat with no further setup.
- No token in the agent's environment, the transcript, the logs, or the Settings snapshot.
- A GitHub mark on the Connectors card and on the Plugins page.

## Non-goals

- GitHub Enterprise hosts, several accounts, or account switching.
- Installing the GitHub CLI; the page links to the installers.
- A GitHub tool of SQUID's own; the agent uses `git` and `gh` through the shell tool.
- Connectors other than GitHub.

## User-visible behavior

**Settings → Connectors** sits after Plugins in the Extensions group. The GitHub card shows the GitHub mark, a one-line description, and a status line: **Connected as @login**, **Not connected**, or **GitHub CLI not found**. When the CLI is missing, the card links to `https://cli.github.com` and offers **Check again**.

**Connect** shows a one-time code in a large mono block with **Copy**, an **Open github.com/login/device** link that opens only on click, a waiting line with the pixel spinner, and **Cancel**. When the user authorizes the code on GitHub, the card shows the account. An expired or refused code says why and offers Connect again.

**Use a token** shows a password field, a **Create a token** link to GitHub's token page with the `repo`, `read:org`, and `workflow` scopes selected, and **Save**. A refused token shows GitHub's message with the token removed.

When connected, the card lists what the agent can do and offers **Disconnect**, which asks for confirmation first.

The Plugins page lists a **GitHub** entry with the GitHub mark; its one-liner is the status line and its page is the same card.

In chat, while an account is connected, the agent's skill catalog lists a `github` skill that tells it how to commit, push, and open pull requests, and to send the user to Settings → Connectors when the CLI is signed out.

## Acceptance criteria

- **AC-1** — Given the Host, when the page asks for the status, then it reports a missing CLI, or the CLI version and the signed-in account or none, using only local `gh` commands with prompts disabled.
- **AC-2** — Given a signed-out CLI, when the user chooses Connect, then the Host yields the one-time code and the github.com device URL, then the account once authorized, or a failure with its reason (`cli-missing`, `login-failed`, `git-setup-failed`, `timeout`); a successful sign-in runs `gh auth setup-git`.
- **AC-3** — Given a pasted token, when the user saves it, then the Host passes it to `gh auth login --with-token` on standard input, never in the arguments, sets Git up, and announces `github-connector/changed`.
- **AC-4** — Given a refused token, a missing CLI, a failed Git setup, or a command past its deadline, when the token sign-in ends, then the Host fails with a named code and a message that never contains the token or a token-shaped string.
- **AC-5** — Given a browser sign-in in progress, when the user cancels or starts another, then the Host stops the running `gh` and the cancelled stream yields nothing more.
- **AC-6** — Given a signed-in CLI, when the user disconnects, then the Host signs the account out (falling back for CLI versions without `--user`) and announces the change; a refused sign-out fails with `github/logout-failed`.
- **AC-7** — Given Settings, when the user opens Connectors or the GitHub entry of the Plugins page, then the card shows the status line, the install link, the device code with Copy, the device link, Cancel, the token form with the prefilled token link, the capability list, and Disconnect behind a confirm step, as the state requires; the Plugins entry draws the GitHub mark.
- **AC-8** — Given a composed Host with the skill registry, when the connector sees a signed-in account, then the agent's catalog lists the bundled `github` skill, and after sign-out it does not.
- **AC-9** — Given a Loader entry, when the command is a relative path with a directory or the state file is relative, then loading fails with a named configuration error.
- **AC-10** — Given the Web UI, when no Connectors card has opened, then nothing asks the Host for the status; after one opened, `github-connector/changed` and `connection/reset` reread it.

## Contracts

- New Host package `@squidharness/squid-api-github-connector`, Remote namespace `githubConnector`:
  - `status(): GitHubConnectorStatus`
  - `connectWithToken(token: string): GitHubConnectorStatus`
  - `beginBrowserLogin(): stream of GitHubBrowserLoginEvent`
  - `disconnect(): GitHubConnectorStatus`
- Remote error codes `github/cli-missing`, `github/login-failed`, `github/git-setup-failed`, `github/logout-failed`; an empty or oversized token is `gateway/bad-request`.
- Event `github-connector/changed()` (emit), added to the forwarded-event allowlist of `squid-api-remotes`.
- Configuration: `command` (string, default `gh`), `timeoutMs` (≥ 1000, default 30000), `loginTimeoutMs` (≥ 60000, default 900000), `loginScopes` (default `repo`, `read:org`, `workflow`), `stateFile` (absolute path, optional; the `web-app` bundle sets `github-connector.json` in the SQUID home).
- New Client package `@squidharness/squid-client-ui-settings-connectors`: `settings.section` `connectors` (group `extensions`, order 16) and `plugins.item` `github` (order 50), locale namespace `settings.connectors`.
- `ui-primitives` adds `PluginArtworkGitHub`, `IconGitHubRegular`, and `IconGitHubMedium`.
- Session-log impact: none.

## Design

The official GitHub CLI owns the credential. The connector signs `gh` in, `gh` stores the token in its own keyring, and `gh auth setup-git` makes `git` ask `gh` for HTTPS credentials. The agent's shell commands then authenticate through the same CLI. The subprocess seam already removes token variables from child environments, so no token is ever passed through SQUID's environment; the token only travels once, from the browser to the Host and into `gh` on standard input.

Status reads use `gh --version` and `gh config get` instead of `gh auth status`, which contacts GitHub, so opening the page sends nothing off the machine. A browser sign-in runs `gh auth login --web` with prompts disabled; in that mode `gh` prints the code and device URL and does not open a browser, so the Web UI shows both and opens github.com only on the user's click.

The `github` skill is offered only while a state file exists. The connector writes it when it observes a signed-in account and removes it on sign-out. Profiles without the file, including snapshot runs with an isolated SQUID home, keep their skill catalog unchanged.

Alternatives considered: storing a token in SQUID's credential store and injecting `GH_TOKEN` into the agent's environment was rejected because the subprocess seam removes such variables on purpose and because it would put the token in every child process. Running the OAuth device flow in SQUID itself was rejected because it would need a registered OAuth app and would duplicate what `gh` already does.

## Risks and mitigations

- **The CLI prints a credential in an error** — failure messages replace the submitted token and any GitHub-token-shaped text with `[redacted]`.
- **A sign-in left running** — the stream stops `gh` when it is disposed or when a newer sign-in starts, and a deadline stops it after `loginTimeoutMs`.
- **Old CLI versions** — sign-out retries without `--user` when the CLI rejects the flag.

## Rollout

Enabled in the `web-app` bundle. No migration: an account the user already signed in with `gh` shows as connected.

## Implementation plan

1. Host package with the Remote, the `gh` runner, and the skill provider; unit and composition tests.
2. Forwarded event and Remote mount in `squid-api-remotes`; bundle rows in `web-app`.
3. GitHub glyphs and Plugins artwork in `ui-primitives`; Plugins page mapping.
4. Client package with the Connectors page and the Plugins entry.
5. Package READMEs and the Connect GitHub guide.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/api/github-connector/tests/connector.spec.ts` — "AC-1: reports a missing CLI without running anything", "AC-1: reads version and the signed-in account from local commands only, non-interactively", "AC-1: reports a signed-out CLI, an unknown version, and no git protocol" | ☑ |
| AC-2 | `packages/api/github-connector/tests/connector.spec.ts` — "AC-2: yields the device code, then the account once the user authorized it" and the other AC-2 cases | ☑ |
| AC-3 | `packages/api/github-connector/tests/connector.spec.ts` — "AC-3: signs in with the token on stdin, sets up git, and announces the change" | ☑ |
| AC-4 | `packages/api/github-connector/tests/connector.spec.ts` — "AC-4: reports a refused token with the CLI message and never the token" and the other AC-4 cases | ☑ |
| AC-5 | `packages/api/github-connector/tests/connector.spec.ts` — "AC-5: cancelling stops gh and yields nothing more; a newer sign-in cancels the older one"; `packages/client/ui-settings-connectors/tests/controller.client.spec.ts` — "AC-7: cancelling aborts the stream…" | ☑ |
| AC-6 | `packages/api/github-connector/tests/connector.spec.ts` — the AC-6 cases | ☑ |
| AC-7 | `packages/client/ui-settings-connectors/tests/card.client.spec.tsx` — the AC-7 cases; `tests/apply.client.spec.ts` — "AC-7: registers Connectors after Plugins and the GitHub plugin entry…"; `packages/client/ui-plugin-manager/tests/components.client.spec.tsx` — "gives the GitHub connector its GitHub mark (specs/client/0015 AC-7)"; `packages/client/ui-settings-general/tests/navigation.client.spec.ts` — "AC-2 projects every product page into its nav group" | ☑ |
| AC-8 | `packages/api/github-connector/tests/composition.spec.ts` — "AC-8: a signed-in connection reaches the agent catalog as the github skill and leaves with sign-out"; `tests/connector.spec.ts` — the AC-8 cases | ☑ |
| AC-9 | `packages/api/github-connector/tests/connector.spec.ts` — "AC-9: fails loud at load for …", "AC-9: accepts an absolute command path" | ☑ |
| AC-10 | `packages/client/ui-settings-connectors/tests/apply.client.spec.ts` — "AC-10: rereads on github-connector/changed and connection/reset once loaded, and stops on teardown"; `tests/controller.client.spec.ts` — "AC-10: queues one reread behind a running read" | ☑ |
