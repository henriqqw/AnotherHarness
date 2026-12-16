# 0004 — Provider health check

| Field | Value |
| --- | --- |
| Status | implemented |
| Area | llm (new llm-health, llm, llm-pi-ai, llm-deepseek; client ui-settings-models) |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [spec llm/0001](0001-honest-rate-limit-awareness.md) (`parseProviderHeaders`), [spec llm/0003](0003-named-model-combos.md), [spec client/0004](../client/0004-settings-redesign.md) (the Models page that shows the results), [spec privacy/0002](../privacy/0002-user-data-privacy-by-default.md) |

The user approved this design in conversation on 2026-12-15, including the answers recorded under [Open questions](#open-questions).

## Problem

A user who pastes a key on the Models page learns whether it works only when a conversation fails. The same holds for a key that expired, an account that ran out of quota, or a base URL that changed. Today `llm/discoverModels` answers a catalog route from the installed pi-ai catalog without any network call (`packages/llm/llm-pi-ai/src/discovery.ts:282-295`). So even "Fetch models" cannot tell a valid key from a typo for the most common providers, and the user has no way to check a provider short of sending a message and spending tokens.

## Goals

- Let the user check one provider, or every configured provider, with an explicit action.
- Use one authenticated, token-free request per provider: the provider's model-listing endpoint, or a documented key endpoint when the listing does not check the key.
- Report a small, fixed set of results that say what the user should do: fix the key, wait, check the network, or nothing.
- Keep results in client memory only, and send nothing that the user did not cause.

## Non-goals

- Background, scheduled, or automatic checks; a check runs only when the user asks.
- Completions, token counts, or any request that spends tokens or quota beyond a listing.
- Routing on results; [spec llm/0003](0003-named-model-combos.md) and [spec llm/0002](0002-user-configured-model-fallback.md) never read them.
- Reporting balances, usage, or rate-limit budgets, even when a key endpoint returns them.
- Checking virtual routes, or routes that are only declared and not configured.

## User-visible behavior

- **Test.** Each provider card on the Models page has a Test button ([spec client/0004](../client/0004-settings-redesign.md)). It shows a spinner, then a status dot and a line of text, for example "Connected · 214 ms · 63 models".
- **Check all.** The page header has a Check all button that tests every configured provider, at most four at a time. Each card updates as its result arrives.
- **Results.**

  | Result | What the user sees |
  | --- | --- |
  | `ok` | "Connected", with the latency and the model count when known. When the endpoint does not check keys, it adds "key not verified". |
  | `auth` | "Key rejected" with the status, or "No API key" when none is stored. |
  | `rate-limited` | "Rate limited", with "try again after 14:05" when the provider says when. |
  | `unreachable` | "Can't reach the provider", or "Timed out after 10 s". |
  | `unverifiable` | "Can't be checked": the provider has no token-free check. |
  | `error` | "Unexpected reply" with the status. |
- **Combos.** The combo editor shows the same dot beside each entry whose provider was checked.
- **Lifetime.** Results last until the page reloads; they are never saved. Nothing is checked when Settings opens, when providers change, or on a timer.

## Acceptance criteria

- **AC-1** — Given an OpenAI-compatible route with a stored key whose endpoint lists three models, when `providerHealth.check({ provider })` is called, then:
  - exactly one `GET` without a body is sent to `{base}/models`, with `Authorization: Bearer <key>` and the `user-agent` attribution header;
  - the result is `ok` with `modelCount: 3`, `keyVerified: true`, and a non-negative `latencyMs`.
- **AC-2** — Given pi-ai routes of each listable protocol, when they are checked, then each sends the request below. The base URL comes from the profile's `baseURL`, else from the installed `@earendil-works/pi-ai` catalog provider, else from the model.

  | Protocol | Request |
  | --- | --- |
  | `anthropic-messages` | `GET {root}/v1/models?limit=1000` with `x-api-key` and `anthropic-version: 2023-06-01` |
  | `google-generative-ai` | `GET {base}/models` with `x-goog-api-key` |
  | `mistral-conversations` | `GET {base}/v1/models` with Bearer |
  | `openai-completions`, `openai-responses` | `GET {base}/models` with Bearer |
- **AC-3** — Given an endpoint that answers with the status below, when it is checked, then the result is:
  - 401 or 403: `auth` with that `status`;
  - 429 with `retry-after: 30`: `rate-limited` with `retryAfterMs: 30000`;
  - 404 or 405: `unverifiable` with that `status`;
  - 500: `error` with `status: 500`;
  - 200 with a body that is not a listing: `error` with `status: 200`.
- **AC-4** — Given a host that fails DNS or refuses the connection, when it is checked, then the result is `unreachable` with `timedOut: false`. Given an endpoint that does not answer within `timeoutMs`, the request is aborted and the result is `unreachable` with `timedOut: true`.
- **AC-5** — Given a route whose adapter requires a credential and resolves none, when it is checked, either alone or by `checkAll`, then the result is `auth` without `status` and no request is sent. Given a custom profile that names no credential, such as a local server, the listing is sent without one, and an `ok` result has `keyVerified: false`.
- **AC-6** — Given a route whose adapter has no token-free check, when it is checked, then the result is `unverifiable` without `status` and no request is sent. Such routes include:
  - Bedrock, Vertex, Azure, and Codex OAuth routes;
  - pi-messages routes;
  - a base URL with an unresolved `{…}` template;
  - `deepseek-account`.
- **AC-7** — Given `deepseek-official` with a stored key and the default endpoint, when it is checked, then the request is `GET https://api.deepseek.com/models` with `Authorization: Bearer <key>`. Given a Config `baseURL` of `https://example.test/anthropic`, the request goes to `https://example.test/models`. No check ever requests `/anthropic/v1/models`.
- **AC-8** — Given a route whose base URL origin is `https://openrouter.ai`, when it is checked, then the request is `GET https://openrouter.ai/api/v1/key` with Bearer. A 2xx JSON object gives `ok` with `keyVerified: true` and no `modelCount`, and a 401 gives `auth`. Given an adapter that marks its listing as one that does not check keys, an `ok` result has `keyVerified: false`.
- **AC-9** — Given every check in AC-1 to AC-8, when the requests are recorded, then each one is a `GET` without a body to a listing or key path, and none reaches a completion, messages, or chat path.
- **AC-10** — Given `concurrency: 4` and ten configured routes, when `checkAll()` runs, then:
  - at most four requests are in flight at once;
  - it returns one `ProviderCheck` for every registered non-virtual route, in `listProviders()` order.

  Given two concurrent `check` calls for one route, they share one request.
- **AC-11** — Given llm-health is mounted, when the plugin loads, `llm/adapters-updated` fires, Settings opens, or time passes, then no check request is sent. A completed check writes no Session event, settings value, or broadcast event, and logs no result or header.
- **AC-12** — Given a provider that is not registered, or the virtual `combo` route, when it is checked, then the call fails with `provider-health/unknown-provider`. Given the caller aborts, the call fails with `gateway/cancelled` and the request is aborted.
- **AC-13** — Given `concurrency` outside 1–16 or `timeoutMs` outside 1000–60000, when the plugin loads, then loading fails naming the field. A valid live edit applies to the next check without remounting.
- **AC-14** — Given the Models page, when the user clicks Test on a card or Check all, then each result renders its dot and localized text as listed under [User-visible behavior](#user-visible-behavior), including "key not verified". The combo editor shows the dot for each checked entry's provider. After a reload no result is shown, and no check was sent without a click.
- **AC-15** — Given any `ProviderCheck`, when it is serialized for the client, then it contains no header, credential, or URL query. `LlmRuntime.healthRequest` is not a Remote method.

## Contracts

### Package `@anotherharness/ah-llm-health`

`packages/llm/llm-health` is a Host plugin (`name = 'llm-health'`, `inject = ['llm']`). It provides the service `providerHealth`, a `TypertRemoteService` with the namespace `providerHealth`, following `UsageService` (`packages/session/session-usage/src/index.ts:63-85`).

- Its `./remote` subpath joins the client Remote aggregate, as `usageRemote` does (`packages/api/remotes/src/client/index.ts:14`, `:188`).
- The web-app bundle mounts it with a row beside `session-usage` (`packages/bundle/web-app/cordis.patch.yml:99-100`). The headless bundle does not mount it.

| Field | Type | Default | Validation |
| --- | --- | --- | --- |
| `concurrency` | integer | `4` | 1–16; checks in flight across all calls |
| `timeoutMs` | integer | `10000` | 1000–60000; from send until the body is read |

Both fields are `.volatile()`.

### Remote methods

```ts ignore-check
type ProviderCheckResult =
  | { kind: 'ok'; latencyMs: number; modelCount?: number; keyVerified: boolean }
  | { kind: 'auth'; status?: number }
  | { kind: 'rate-limited'; retryAfterMs?: number }
  | { kind: 'unreachable'; timedOut: boolean }
  | { kind: 'unverifiable'; status?: number }
  | { kind: 'error'; status: number }

interface ProviderCheck {
  provider: string
  /** Host epoch milliseconds when the result was settled. */
  checkedAt: number
  result: ProviderCheckResult
}

@Remote('check') check(request: { provider: string }, signal: AbortSignal): Promise<ProviderCheck>
@Remote('checkAll') checkAll(request: Record<string, never>, signal: AbortSignal): Promise<ProviderCheck[]>
```

- **`check`** checks one registered route. An unregistered or `virtual` route fails with `RemoteError` `provider-health/unknown-provider` (`{ provider }`), declared in `RemoteErrorDetailsMap` as `packages/api/session-controller/src/types.ts:203-208` does.
- **`checkAll`** checks every route that `ctx.llm.listProviders()` returns without `virtual`, through the same limiter.
- **Sharing.** A check already in flight for a route is shared by later callers.
- **Abort.** It fails the call with `gateway/cancelled`. It aborts the request only when no other caller is waiting on it.
- **`siteIcon`.** [Spec client/0004](../client/0004-settings-redesign.md) adds a third method, `siteIcon`, under the same explicit-only rules.

### Request seam in `ah-llm`

```ts ignore-check
interface LlmHealthRequest {
  /** Absolute URL; its origin is the route's configured endpoint origin. */
  url: string
  /** Includes the credential; held by the Host only, never returned or logged. */
  headers: Record<string, string>
  /** How a 2xx body is read. */
  reads: 'model-listing' | 'key-info'
  /** False when no credential is sent or the endpoint answers without checking it. */
  verifiesKey: boolean
}
```

- **`LlmAdapter.healthRequest(provider, signal)`** is a new base method on `LlmAdapter` (`packages/llm/llm/src/index.ts:209`). It resolves to `undefined` by default, which means `unverifiable`. An adapter that needs a credential and resolves none throws `LlmError` `MISSING_CREDENTIAL`.
- **`LlmRuntime.healthRequest(provider, signal)`** delegates to the route's adapter. It throws `NO_ADAPTER` for an unregistered route. It is not a `@Remote`, because the headers carry the credential.
- **Shared helpers.** `modelListingRequest({ baseURL, api, apiKey, headers })` and `readModelListing(response, url)` move from pi-ai discovery into `ah-llm`: the listing URL rules (`packages/llm/llm-pi-ai/src/discovery.ts:124-130`), the bounded read with its 4 MiB ceiling (`:137`), and the listing parser (`:188`). Discovery and health use the same code.
- **`attributionHeaders()`** (`packages/llm/llm/src/attribution.ts:64`) is the only non-credential header added. No other identifying header is sent.

### Adapter implementations

- **pi-ai** (`PiAiAdapter`, `packages/llm/llm-pi-ai/src/adapter.ts:230`).
  - The base URL is the profile `baseURL`, else `catalogProvider(id).baseUrl` (`packages/llm/llm-pi-ai/src/catalog.ts:199`), else the first model's `baseUrl`.
  - The credential is the one a model request of the route would use (`packages/llm/llm-pi-ai/src/index.ts:183-206`).
  - The protocols in AC-2 build listing requests. Every other protocol (Bedrock SigV4, Vertex, Azure, Codex OAuth, pi-messages) returns `undefined`, as does any URL that still holds a `{…}` template.
  - An origin of `https://openrouter.ai` builds `GET {origin}/api/v1/key` with `reads: 'key-info'`, because its model listing answers without a key.
- **DeepSeek.** `registerDeepSeekProvider` (`packages/llm/llm-deepseek/src/host.ts:17`) accepts an optional health builder.
  - `llm-deepseek-api-key` passes one that sends `GET {origin}/models` with `Authorization: Bearer <key>`. The origin is that of the resolved base URL: Config `baseURL`, then `$DEEPSEEK_BASE_URL`, then `PUBLIC_BASE_URL` (`packages/llm/llm-deepseek/src/config.ts:106`).
  - `llm-deepseek-account` passes none, so it is `unverifiable`.
- **The combo adapter** ([spec llm/0003](0003-named-model-combos.md)) keeps the default. `checkAll` skips it as virtual.

### Classification

| Outcome | Result |
| --- | --- |
| `healthRequest` throws `MISSING_CREDENTIAL` | `auth`, no `status`, no request |
| `healthRequest` resolves `undefined`, or throws for another reason | `unverifiable`, no `status`, no request |
| fetch rejects (DNS, connection, TLS) | `unreachable`, `timedOut: false` |
| no complete reply within `timeoutMs` | `unreachable`, `timedOut: true` |
| 2xx and a readable body | `ok`; `latencyMs` from send to response headers; `modelCount` from a `data` array, a `models` array, or a `models` object map, for `model-listing` only; `keyVerified` from the request |
| 2xx and an unreadable body | `error` with the status |
| 401, 403 | `auth` with the status |
| 429 | `rate-limited`; `retryAfterMs` from `parseProviderHeaders(headers, { now })` (`packages/llm/llm/src/provider-headers.ts:34`) |
| 404, 405 | `unverifiable` with the status |
| any other status | `error` with the status |

A readable body for `key-info` is a JSON object, and none of its fields are kept.

### State, logs, and persistence

There is no Session event, projection, settings write, cache, or broadcast event. The Host returns each result to its caller only. The client keeps the latest result per route in a non-persisted store of ui-settings-models, so a reload clears it. No `SessionEventMap`, persistence, or format change.

## Design

### Why a model listing

Listing models is the one request that every common provider documents, that checks the credential, and that costs no tokens. A one-token completion was rejected because it spends tokens and quota. A `HEAD` or unauthenticated probe was rejected because it says nothing about the key.

Model discovery is not reused as is. It answers catalog routes from the catalog on purpose, because the catalog has context windows that no listing reports. It also serves the settings form's draft with a typed key. Health is a separate path over shared helpers, with its own limiter and timeout.

### DeepSeek endpoint

DeepSeek official speaks Anthropic Messages at `https://api.deepseek.com/anthropic` (`PUBLIC_BASE_URL`). That compatible surface documents the Messages endpoint, not a model listing. DeepSeek's documented List Models endpoint is `GET https://api.deepseek.com/models` with Bearer auth.

The check uses `{origin}/models` because:
- it costs no tokens;
- it accepts the same key that model requests send as `x-api-key` (`packages/llm/llm-deepseek-api-key/src/index.ts:41`);
- its origin already receives that key, so the check sends the key nowhere new.

An endpoint set through `$DEEPSEEK_BASE_URL` that has no `/models` answers 404, which reads as `unverifiable`.

### Keys that a listing does not check

OpenRouter lists models without authentication, so a listing `ok` says nothing about the key. Its documented key endpoint, `GET /api/v1/key`, rejects an invalid key, so the check uses it. When a provider is known to list without a key and no key endpoint is documented, the adapter sets `verifiesKey: false`. The UI then says "key not verified" rather than "Connected" alone. A custom profile without a credential is treated the same way, because nothing was verified.

### Explicit use only

The only shipped callers are the Test and Check all buttons. Nothing registers a timer, a load-time check, or a listener that checks. A script that calls the Remote through the Gateway acts on the user's behalf in the same way. Each request goes only to the origin that the user configured for that route, with that route's own credential, which is the same destination as its model requests.

### Privacy

The implementation adds an item to "What leaves the machine" in [docs/privacy.md](../../docs/privacy.md) and its Chinese counterpart. It says: "Provider checks you run: Test and Check all on the Models page send one model-listing or key request to each checked provider's own endpoint with its credential. They spend no tokens, and the results stay in the page."

## Risks and mitigations

- **Repeated checks trip a provider's rate limit.** Checks are explicit, at most `concurrency` run at once, and a 429 is reported, not retried.
- **A listing that ignores the key reports a false `ok`.** The key endpoint and `keyVerified: false` cover the known case. The UI says when a key is not verified.
- **A large or hostile reply.** The read is capped at 4 MiB and limited by `timeoutMs`, and only a count is kept.
- **A credential in an error message or log.** Results carry no headers, URLs, or bodies. The seam is not a Remote. Errors name the route only.
- **Provider endpoints move.** Paths come from the catalog and from one table in the shared helper. A changed path reads as `unverifiable` or `error`, never as `ok`.

## Rollout

- **P1 (Host).** It adds:
  - the seam and the shared helpers in `ah-llm`;
  - the pi-ai and DeepSeek builders;
  - the `ah-llm-health` package, its README with the Model Experience section, and the web-app row;
  - the Remote aggregate entry;
  - the privacy line;
  - the generated catalogs.
- **P2 (Client).** It adds the Test and Check all actions and the result rendering, with [spec client/0004](../client/0004-settings-redesign.md).

The feature has no flag. It does nothing until the user clicks, and no upgrade-guide entry is needed.

## Implementation plan

1. Move `listingUrl`, `readBounded`, and `readListing` into `ah-llm` as shared helpers, with pi-ai discovery tests kept green.
2. Add `LlmHealthRequest`, `LlmAdapter.healthRequest`, and `LlmRuntime.healthRequest`, with contract tests for `NO_ADAPTER` and the default.
3. Implement the pi-ai builder (protocol table, catalog base URL, templated URLs, OpenRouter key endpoint) and the DeepSeek builders.
4. Scaffold `packages/llm/llm-health`: Config, limiter, in-flight sharing, timeout, classification, and Remote methods.
5. Register the web-app row and the Remote aggregate entry. Write the privacy line in both languages.
6. Client: the result store, the Test and Check all actions, and English and Chinese copy for every result.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/llm/llm-health/tests/check.spec.ts` | ☑ |
| AC-2 | `packages/llm/llm-pi-ai/tests/health-request.spec.ts` | ☑ |
| AC-3 | `packages/llm/llm-health/tests/classify.spec.ts` | ☑ |
| AC-4 | `packages/llm/llm-health/tests/check.spec.ts` (DNS failure, timeout) | ☑ |
| AC-5 | `packages/llm/llm-health/tests/check.spec.ts`, `packages/llm/llm-pi-ai/tests/health-request.spec.ts` (missing and keyless credentials) | ☑ |
| AC-6 | `packages/llm/llm-pi-ai/tests/health-request.spec.ts`, `packages/llm/llm-deepseek-account/tests/health-request.spec.ts` | ☑ |
| AC-7 | `packages/llm/llm-deepseek-api-key/tests/health-request.spec.ts` | ☑ |
| AC-8 | `packages/llm/llm-pi-ai/tests/health-request.spec.ts` (OpenRouter), `packages/llm/llm-health/tests/classify.spec.ts` | ☑ |
| AC-9 | `packages/llm/llm-health/tests/no-token-spend.spec.ts` | ☑ |
| AC-10 | `packages/llm/llm-health/tests/limiter.spec.ts` | ☑ |
| AC-11 | `packages/llm/llm-health/tests/explicit-only.spec.ts` | ☑ |
| AC-12 | `packages/llm/llm-health/tests/check.spec.ts` (unknown route, abort) | ☑ |
| AC-13 | `packages/llm/llm-health/tests/config.spec.ts` | ☑ |
| AC-14 | `packages/client/ui-settings-models/tests/provider-health.client.spec.ts`, `packages/client/ui-settings-models/tests/components.client.spec.tsx`, `packages/client/ui-llm-limits/tests/combo-editor.client.spec.tsx` | ☑ |
| AC-15 | `packages/llm/llm-health/tests/check.spec.ts` (serialized results), `packages/llm/llm/tests/health-request.spec.ts` | ☑ |

Each test name contains its criterion ID. The tests stub `fetch` and send nothing off the machine. Additional checks:
- the root `AGENTS.md` gates, with `gen-cordis-catalog` and `gen-config-catalog`;
- for P2, `test:gui`, `verify-client-ui-i18n`, and `test:web` in replay mode.

## Open questions

None remain. These were settled with the user on 2026-12-15:
1. A route that needs a credential and has none reports `auth` and sends no request, and Check all includes it.
2. `deepseek-account` stays `unverifiable`.
3. A listing that does not check the key uses a documented key endpoint (OpenRouter `GET /api/v1/key`). Otherwise the result is `ok` with `keyVerified: false`, and the UI says so.
4. DeepSeek official is checked at `{origin}/models`, and `/anthropic/v1/models` is not used.
