---
description: "The SearXNG-backed search provider for ctx.web: how deployments search the web through a SearXNG metasearch instance they host, with no API key."
kind: "package-reference"
---

# @anotherharness/ah-web-search-searxng

English | [中文](README.zh.md)

## Summary

With `ah-web-search-searxng`, the harness searches the web through a SearXNG metasearch instance, typically one you host, without an API key or vendor account. Choose it when a deployment can reach an instance that serves JSON output and wants that instance's settings to choose the upstream engines. Results carry the snippets, titles, and publication dates the instance returns; a result without a snippet is dropped. The provider does not check that the instance is running, so an unreachable instance fails each search. The model-facing `web_search` tool lives in `ah-tool-web`.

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

Mount the provider in a composition that already loads the web service; it registers as the `searxng` search provider, so `ctx.web.search()` resolves it automatically when it is the only usable search backend — or pin it with `searchProvider: searxng`.

### When to choose it

Choose this backend when a deployment can reach a SearXNG instance and wants web search without an API key, with the instance's engine settings deciding which upstream engines answer. The provider requests `format=json`, so the instance must list `json` under `search.formats` in its `settings.yml`. The repository's [docker/searxng.yml](../../../docker/searxng.yml) Compose file publishes an instance on `127.0.0.1:8888`, the default base URL, with a [settings file](../../../docker/searxng-config/settings.yml) that enables `json`. Without a reachable instance, choose a key-based backend such as [`ah-web-search-exa`](../web-search-exa/README.md).

### Minimal configuration

Load the web service and the provider; `baseURL`, `categories`, and `language` fall back to launch-environment variables and then to defaults that match a local instance, and a configured value wins over its variable.

```yaml
- name: '@anotherharness/ah-web'
- name: '@anotherharness/ah-web-search-searxng'
  config:
    baseURL: http://127.0.0.1:8888
```

| Field | Default | Meaning |
|---|---|---|
| `baseURL` | `$SEARXNG_BASE_URL`, then `http://127.0.0.1:8888` | Instance base URL; one trailing slash is removed and `/search` is appended. An unparseable value makes the provider unavailable |
| `categories` | `$SEARXNG_CATEGORIES`, then `general` | Comma-separated SearXNG categories sent with every search, such as `general,it,science` |
| `language` | `$SEARXNG_LANGUAGE`, then `all` | SearXNG language sent with every search, such as `en`, or `all` for any language |
| `numResults` | (unset) | Default result count when a request carries no `maxResults`; must be a positive integer |

[`src/index.ts`](src/index.ts) declares every accepted field and its JSDoc.

### What a search returns

Each SearXNG result maps to a `WebSearchSource`: `url`, the trimmed `title`, the trimmed `content` as `snippet`, and the trimmed `publishedDate` as `publishedAt`. A result with blank or absent `content` is dropped, blank titles and dates are omitted, and sources keep the instance's order without deduplication. The first non-blank string in SearXNG's `answers[]` becomes the result `content` unchanged. A request's `maxResults` wins over the configured `numResults` default; because the SearXNG request carries no result count, the provider truncates the mapped sources to that bound itself and sets `truncated` when the bound removes any.

### Failures and recovery

Provider failures surface as `WebError` `WEB_PROVIDER_ERROR`: an unreachable instance, a non-2xx response, and a body that does not parse as JSON or that the result mapping cannot read. An aborted request surfaces as `WEB_ABORTED`. Messages for network and HTTP failures name the base URL to check. The request carries no credential and follows HTTP redirects. Callers route on the code; the model-facing `web_search` tool surfaces failures to the model under its own error wrapper.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the provider; the observable behavior is fully covered in [Use this package](#use-this-package).

### Design philosophy

The provider is a thin adapter over SearXNG's JSON search API with three rules:

- **Selection without network access.** `available()` only checks that `baseURL` parses, so provider selection never contacts the instance; the first search shows whether it is reachable.
- **Snippet-bearing sources only.** A source gets its `snippet` only from the engine's `content`; a result without one is dropped, so every source the model receives carries text.
- **Client-side result bound.** The request carries no result count, so the provider cuts the mapped sources to `maxResults` and reports `truncated` itself.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config schema, launch-environment fallback, provider registration |
| [`src/provider.ts`](src/provider.ts) | The `SearXNGSearchProvider`: request dispatch, failure classification, result mapping |
| [`src/types.ts`](src/types.ts) | SearXNG wire types: `SearXNGResponse`, `SearXNGResult` |

### Request and mapping flow

`search()` sends `GET {baseURL}/search` with the query as `q`, `format=json`, and the configured `categories` and `language`, plus an `accept: application/json` header and a fixed AnotherHarness `user-agent`; it follows redirects. A non-2xx status fails before the body is read. The parsed `results[]` are mapped one by one, snippet-less entries dropped, and the list is cut to the request's `maxResults`, else `numResults`; the first non-blank string answer becomes `content`. An abort — a `DOMException` named `AbortError` — becomes `WEB_ABORTED`; anything else becomes `WEB_PROVIDER_ERROR`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the shared types to the service, the model-facing tool, the design rationale, and the upstream API.

- [Web subsystem](../../../docs/subsystems/web.md) — the search request and result types, provider availability, and error codes.
- [Web package map](../README.md) — the web package family and each role.
- [ah-web](../web/README.md) — the web service this provider registers into.
- [ah-tool-web](../tool-web/README.md) — the model-facing `web_search` tool that renders this provider's sources.
- [Web capability seam decision](../../../.agents/notes/implemented/architecture/2026-06-24-web-capability-seam.md) — why search and fetch share one provider-selection service.
- [SearXNG documentation](https://searxng.github.io/searxng/) — instance settings, engines, categories, and the search API this provider calls.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through `ah-tool-web`, which retains this provider's `maxResults`-bounded URLs, titles, snippets, publication dates, and first string answer, or its exact `SearXNG search aborted`, `SearXNG request failed — is SearXNG running at <base>? Error: <error>`, `SearXNG returned HTTP <status> — check the instance at <base>`, and `SearXNG returned an unprocessable response: <error>` failures under the consumer's error wrapper.

#### KV Cache effect

No direct invalidation; the named consumer owns any request-prefix changes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define when the provider is a poor fit. They are current package constraints.

- **Selection never checks the instance** — `available()` only parses `baseURL`, and the default always parses, so a mounted provider stays selectable while no instance answers; each search then fails as `WEB_PROVIDER_ERROR`, and mounting it beside another usable search provider without `searchProvider` fails selection as `WEB_PROVIDER_AMBIGUOUS`.
- **A result with blank or absent `content` is dropped entirely** — there is no snippet to map, and the request carries no result count, so a search can return fewer sources than `maxResults`.
- **Categories and language are deployment-wide** — every search sends the configured `categories` and `language`, and a request cannot change them; other SearXNG search parameters, such as `engines`, `time_range`, `safesearch`, and `pageno`, are never sent.
- **Only string answers reach `content`** — the first non-blank string in `answers[]` becomes `content` without a source URL; non-string answers, `infoboxes`, and `suggestions` are discarded.
- **The JSON body is cast, not validated** — a body without `results[]` yields an empty result instead of an error, a result without `url` still becomes a source, and only fields the mapping reads can fail the search as `WEB_PROVIDER_ERROR`.
- **Abort classification is error-shape-based** — only a `DOMException` named `AbortError` maps to `WEB_ABORTED`; an abort carrying a custom reason (such as `ah-timeout`'s `TimeoutReason`) surfaces as `WEB_PROVIDER_ERROR` with the `is SearXNG running` message.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
