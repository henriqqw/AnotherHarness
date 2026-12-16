---
description: "The SearXNG-backed search provider for ctx.web: how deployments search the web through a SearXNG metasearch instance they host, with no API key."
kind: "package-reference"
---

# @squidharness/squid-web-search-searxng

English | [中文](README.zh.md)

## Summary

With `squid-web-search-searxng`, the harness searches the web through a SearXNG metasearch instance, typically one you host, without an API key or vendor account. Choose it when a deployment can reach an instance that serves JSON output and wants that instance's settings to choose the upstream engines. Results carry the snippets, titles, and publication dates the instance returns; a result without a URL or a snippet is dropped. The provider does not check that the instance is running, so an unreachable instance fails each search. The model-facing `web_search` tool lives in `squid-tool-web`.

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

Choose this backend when a deployment can reach a SearXNG instance and wants web search without an API key, with the instance's engine settings deciding which upstream engines answer. The provider requests `format=json`, so the instance must list `json` under `search.formats` in its `settings.yml`. The repository's [docker/searxng.yml](../../../docker/searxng.yml) Compose file publishes an instance on `127.0.0.1:8888`, the default base URL, with a [settings file](../../../docker/searxng-config/settings.yml) that enables `json`. Without a reachable instance, choose a key-based backend such as [`squid-web-search-exa`](../web-search-exa/README.md).

### Minimal configuration

Load the web service and the provider; `baseURL`, `categories`, and `language` fall back to launch-environment variables and then to defaults that match a local instance, and a configured value wins over its variable.

```yaml
- name: '@squidharness/squid-web'
- name: '@squidharness/squid-web-search-searxng'
  config:
    baseURL: http://127.0.0.1:8888
```

| Field | Default | Meaning |
|---|---|---|
| `baseURL` | `$SEARXNG_BASE_URL`, then `http://127.0.0.1:8888` | Instance base URL; one trailing slash is removed and `/search` is appended. An unparseable value makes the provider unavailable |
| `categories` | `$SEARXNG_CATEGORIES`, then `general` | Comma-separated SearXNG categories sent with every search, such as `general,it,science` |
| `language` | `$SEARXNG_LANGUAGE`, then `all` | SearXNG language sent with every search, such as `en`, or `all` for any language |
| `numResults` | (unset) | Default result count when a request carries no `maxResults`; must be a positive integer |
| `userAgent` | `Mozilla/5.0 (compatible)` | `user-agent` header sent with every search; set it when a proxy or rate limiter in front of the instance filters on it. A value that is not a valid HTTP header value fails plugin load |

[`src/index.ts`](src/index.ts) declares every accepted field and its JSDoc.

### What a search returns

Each SearXNG result maps to a `WebSearchSource`: the trimmed `url`, the trimmed `title`, the trimmed `content` as `snippet`, and the trimmed `publishedDate` as `publishedAt`. A result with a blank or absent `url` or `content` is dropped, blank titles and dates are omitted, and sources keep the instance's order without deduplication. The first non-blank string in SearXNG's `answers[]` becomes the result `content` unchanged. A request's `maxResults` wins over the configured `numResults` default; because the SearXNG request carries no result count, the provider truncates the mapped sources to that bound itself and sets `truncated` when the bound removes any.

### Failures and recovery

Provider failures surface as `WebError` `WEB_PROVIDER_ERROR`: an unreachable instance, a non-2xx response, and a body that does not follow SearXNG's JSON format. Such a body does not parse as JSON, lacks the `results` array, or holds a `results[]` entry that is not an object or whose `url`, `title`, `content`, or `publishedDate` is neither a string nor `null`; for a body that parses, the message names the first invalid JSON path, such as `results.1.content`. A cancellation, meaning the caller's signal aborts while the request or the body read is in progress, surfaces as `WEB_ABORTED` whatever reason the signal carries, and that reason, such as an `squid-timeout` `TimeoutReason`, becomes the error's `cause`. Messages for network and HTTP failures name the base URL to check. The request carries no credential and follows HTTP redirects. Callers route on the code; the model-facing `web_search` tool surfaces failures to the model under its own error wrapper.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the provider; the observable behavior is fully covered in [Use this package](#use-this-package).

### Design philosophy

The provider is a thin adapter over SearXNG's JSON search API with four rules:

- **Selection without network access.** `available()` only checks that `baseURL` parses, so provider selection never contacts the instance; the first search shows whether it is reachable.
- **Validation at the wire boundary.** Before mapping, the body is checked against the fields the mapping reads, so a body in another format fails the search instead of reading as no results, and fields the mapping does not read can change freely.
- **Linked, snippet-bearing sources only.** A source needs a URL and gets its `snippet` only from the engine's `content`; a result without either is dropped, so every source the model receives carries a link and text.
- **Client-side result bound.** The request carries no result count, so the provider cuts the mapped sources to `maxResults` and reports `truncated` itself.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config schema, launch-environment fallback, `userAgent` header check, provider registration |
| [`src/provider.ts`](src/provider.ts) | The `SearXNGSearchProvider`: request dispatch, JSON validation, failure classification, result mapping |
| [`src/types.ts`](src/types.ts) | SearXNG wire types for the validated fields: `SearXNGResponse`, `SearXNGResult` |

### Request and mapping flow

`search()` sends `GET {baseURL}/search` with the query as `q`, `format=json`, and the configured `categories` and `language`, plus an `accept: application/json` header and the configured `user-agent`, by default the generic `Mozilla/5.0 (compatible)`; it follows redirects. A non-2xx status fails before the body is read. The parsed body is validated with a zod schema limited to the fields the mapping reads, so other fields never fail a search and `answers[]` entries stay unchecked. The `results[]` are mapped one by one, entries without a URL or snippet dropped, and the list is cut to the request's `maxResults`, else `numResults`; the first non-blank string answer becomes `content`. A rejection of the request or the body read while the caller's signal is aborted becomes `WEB_ABORTED` with the signal's reason as `cause`, because `fetch` rejects with that reason rather than an `AbortError` when the signal carries one; anything else becomes `WEB_PROVIDER_ERROR`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the shared types to the service, the model-facing tool, the design rationale, and the upstream API.

- [Web subsystem](../../../docs/subsystems/web.md) — the search request and result types, provider availability, and error codes.
- [Web package map](../README.md) — the web package family and each role.
- [squid-web](../web/README.md) — the web service this provider registers into.
- [squid-tool-web](../tool-web/README.md) — the model-facing `web_search` tool that renders this provider's sources.
- [Web capability seam decision](../../../.agents/notes/implemented/architecture/2026-06-24-web-capability-seam.md) — why search and fetch share one provider-selection service.
- [SearXNG documentation](https://searxng.github.io/searxng/) — instance settings, engines, categories, and the search API this provider calls.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through `squid-tool-web`, which retains this provider's `maxResults`-bounded URLs, titles, snippets, publication dates, and first string answer, or its exact `SearXNG search aborted`, `SearXNG request failed — is SearXNG running at <base>? Error: <error>`, `SearXNG returned HTTP <status> — check the instance at <base>`, and `SearXNG returned an unprocessable response: <error>` failures under the consumer's error wrapper.

#### KV Cache effect

No direct invalidation; the named consumer owns any request-prefix changes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define when the provider is a poor fit. They are current package constraints.

- **Selection never checks the instance** — `available()` only parses `baseURL`, and the default always parses, so a mounted provider stays selectable while no instance answers; each search then fails as `WEB_PROVIDER_ERROR`, and mounting it beside another usable search provider without `searchProvider` fails selection as `WEB_PROVIDER_AMBIGUOUS`.
- **A result without a URL or snippet is dropped entirely** — a blank or absent `url` or `content` leaves no link or snippet to map, and the request carries no result count, so a search can return fewer sources than `maxResults`.
- **Categories and language are deployment-wide** — every search sends the configured `categories` and `language`, and a request cannot change them; other SearXNG search parameters, such as `engines`, `time_range`, `safesearch`, and `pageno`, are never sent.
- **Only string answers reach `content`** — the first non-blank string in `answers[]` becomes `content` without a source URL; non-string answers, `infoboxes`, and `suggestions` are discarded.
- **A type change in a read field fails every search** — the body is validated with `url`, `title`, `content`, and `publishedDate` as strings or `null`, so a SearXNG release or plugin that changes one of those types fails each search as `WEB_PROVIDER_ERROR` until the provider is updated; the message names the field's JSON path.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
