# Privacy

English | [中文](privacy.zh.md)

This reference states what SQUID sends off your machine. The shipped composition is anonymous and private by default: nothing leaves the machine unless you directly cause it, and no request carries a persistent identity for your installation. [Spec 0002](../specs/privacy/0002-user-data-privacy-by-default.md) records the requirements and their tests.

## What leaves the machine

Only the traffic you cause:

- **Model requests** to the providers you configure on the [Models page](user/guide/providers.md). Each request carries the conversation the model needs, the provider credential, an optional per-conversation Session id that providers can use for prompt caching, and a `user-agent` naming the application. When you list fallback models under Settings → Models, a rate- or quota-limited request continues on the first of those routes with that provider's own credential, and the chat shows each switch; the list is empty by default. When you pick a model combo, its requests go to the combo's entries in order, each with its provider's own credential, and the chat shows each change of entry; no combo exists by default. A resume after a provider limit sends one such request at the reset time, possibly while you are away, only after you click **Resume at** on the failed turn or choose **Automatic** under **Settings → Models**; it goes to the provider the conversation already uses, with no new destination, header, or identifier.
- **Commit messages you generate**: **Generate Commit Message** in Source Control sends one request to the provider and model the conversation last used, carrying a fixed instruction, the names of the staged files and the staged diff, cut to `messageDiffMaxBytes` (64 KiB by default). It is sent only when you press the button, whose tooltip names the model, and it carries no Session id.
- **Web tools** the agent runs: search queries go to the configured search provider, and fetched pages see the generic `user-agent` `Mozilla/5.0 (compatible)`.
- **Provider account sign-in** that you start, such as DeepSeek Account, which contacts that provider's platform.
- **Provider checks you run**: Test and Check all on the Models page send one model-listing or key request to each checked provider's own endpoint with its credential. They spend no tokens, and the results stay in the page. **Use site icon** in a provider's Edit form fetches `/favicon.ico` from that provider's own site, without a credential.
- **Opt-in capabilities** you enable yourself, such as [browser use and desktop use](user/guide/browser-and-desktop.md) or MCP servers.
- **Skill sources you refresh**: Refresh on a Git source in [Skills](user/guide/skills.md) runs your Git against the host in that source's URL, which receives what your Git configuration sends. Adding a source, reviewing, installing, and folder sources send nothing.

## What never leaves the machine

- No telemetry, product analytics, or crash upload is mounted.
- Session logs, feedback, ratings, and edits stay in the local Session log.
- No persistent installation identifier is sent to any provider.
- The plugin installer does not probe package registries in the background.
- The support link opens the configured page without account, build, or device data.

## Optional capabilities for operators

The packages behind the removed behavior remain in the repository as `optional` packages that no shipped bundle mounts: `session-log-deepseek`, `session-telemetry-otel`, `otel`, `host-product-telemetry-otel`, `client-product-analytics`, and `plugin-package-inventory-deepseek`. An operator who wants them inserts their rows explicitly in a profile patch and points any collector at infrastructure they control.

## Data at rest

Sessions, attachments, credentials, and settings live under the Harness home (`~/.squid`). Credentials are stored with owner-only permissions. Nothing in the Harness home is uploaded by the shipped composition.
