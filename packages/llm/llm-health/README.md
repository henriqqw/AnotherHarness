---
description: "Explicit, token-free provider health checks and site-icon fetches for maintainers composing or debugging the providerHealth Remote behind Settings → Models."
kind: "package-reference"
---

# @squidharness/squid-llm-health

English | [中文](README.zh.md)

## Summary

This package serves the `providerHealth` Remote namespace behind the Test and Check all buttons on Settings → Models. A check sends one token-free `GET` to a provider route's own model listing or key endpoint, with that route's credential, and reports reachability, latency, and model count, or a rejected key, rate limit, network failure, or no available check. Nothing runs at load, on a timer, or on a registry change, and results go only to the caller. Use it when a composition should let users check provider routes without spending tokens.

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

Mount the service beside the LLM runtime. Each route's adapter builds its request through `LlmAdapter.healthRequest`; a route whose adapter builds none reports `unverifiable`.

### Composition

```yaml
- name: '@squidharness/squid-llm-health'
  config:
    concurrency: 4
    timeoutMs: 10000
```

| Field | Default | Meaning |
|---|---|---|
| `concurrency` | 4 | Checks in flight at once across every call, 1–16 |
| `timeoutMs` | 10000 | Milliseconds from send until the reply body is read, 1000–60000 |

Both fields are live: an edit applies to the next check without a remount.

### The Remote

- `providerHealth.check({ provider })` checks one registered route and returns a `ProviderCheck`: the route, `checkedAt`, and a `result`.
- `providerHealth.checkAll({})` checks every registered route that is not virtual, in `listProviders()` order.
- `providerHealth.siteIcon({ provider })` fetches `/favicon.ico` from the route's endpoint origin, on the user's click, and returns it as a data URI. The Host does not store it.

| Result | When |
|---|---|
| `ok` | A 2xx reply that reads as a model listing (with `modelCount`) or a key record; `keyVerified` is false when no key was sent or the endpoint answers without checking it |
| `auth` | A 401 or 403 (with `status`), or a credential the route needs but cannot resolve (no request is sent) |
| `rate-limited` | A 429, with the provider's `retry-after` as `retryAfterMs` when given |
| `unreachable` | No reply, with `timedOut` when `timeoutMs` passed first |
| `unverifiable` | The route has no token-free check (no request is sent), or the endpoint answered 404 or 405 |
| `error` | Any other status, or a 2xx reply that is not a listing |

### Failures and recovery

An unregistered or virtual route fails with `provider-health/unknown-provider`. A caller that aborts gets `gateway/cancelled`; the request itself is aborted once no caller waits on it. Icon fetches fail with `provider-icon/not-found` (no origin, a non-2xx reply, a cross-origin redirect, or more than three redirects), `provider-icon/unsupported` (not PNG, ICO, or SVG), `provider-icon/too-large` (over 64 KB), or `provider-icon/unreachable`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The adapter owns the endpoint and the credential; this package owns sending and classifying. `ctx.llm.healthRequest` is not a Remote method, so the headers that carry the credential never reach a client, and a `ProviderCheck` holds no header, URL, or body. Concurrent checks of one route share one request, and every check from every caller passes one limiter.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `ProviderHealthService`: Config, the three Remote methods, shared in-flight checks, and credential errors |
| [`src/limiter.ts`](src/limiter.ts) | First-come slots with a live limit and abortable waits |
| [`src/probe.ts`](src/probe.ts) | One bodiless `GET` with its deadline, and the result classification |
| [`src/site-icon.ts`](src/site-icon.ts) | The credential-free icon fetch, same-origin redirects, the byte ceiling, and format sniffing |
| [`src/types.ts`](src/types.ts) | Requests, results, and Remote error details |

### Requests

A request carries only the headers its adapter built: the credential header a model request would use, any protocol version header, and the attribution `user-agent`. Redirects are not followed, so a redirecting endpoint reports `error` with its status. Latency runs from send to response headers; reading the body counts toward `timeoutMs`, and a listing larger than 4 MiB reports `error`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Provider health check spec](../../../specs/llm/0004-provider-health-check.md) — the accepted behavior and its acceptance criteria.
- [LLM runtime package](../llm/README.md) — the `healthRequest` adapter seam and the shared listing reader.
- [pi-ai adapter package](../llm-pi-ai/README.md) — how pi-ai routes pick their check.
- [Privacy](../../../docs/privacy.md) — what a provider check sends.

-----

<a id="model-experience"></a>
## Model Experience

None, as the health check sends token-free listing or key requests the user asks for and returns their results to Settings; it registers nothing model-facing.

#### KV Cache effect

None; the package never sends a model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what a check can prove.

- **A listing proves reachability, not a model** — an `ok` route can still fail a request for a model it lists, or for one its key cannot use.
- **Some listings ignore the key** — such routes report `keyVerified: false`, and a wrong key shows only at the first model request.
- **No history** — results live in the page that asked; a reload or a second window starts empty.
- **Icons are only `/favicon.ico`** — a site that declares its icon elsewhere in its HTML reports `provider-icon/not-found`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The virtual `combo` route of llm/0003 is recognized by a `virtual: true` field on its `listProviders()` entry, read structurally so this package does not depend on that change.

</details>
