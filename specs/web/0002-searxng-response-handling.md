# 0002 — SearXNG search response handling

| Field | Value |
| --- | --- |
| Status | implemented |
| Area | web (`squid-web-search-searxng`) |
| Owner | henriqqw |
| Created | 2026-12-14 |
| Related | [package README](../../packages/web/web-search-searxng/README.md), [spec 0002](../privacy/0002-user-data-privacy-by-default.md) (`web-fetch-http` `user-agent`), [web capability seam decision](../../.agents/notes/implemented/architecture/2026-06-24-web-capability-seam.md) |

## Problem

`SearXNGSearchProvider.search()` casts the parsed body to `SearXNGResponse` without checking it. A 2xx body of `{}`, such as one served by another JSON service at the configured base URL, returns an empty result that reads as "no results", and a `results[]` entry with `content` but no `url` becomes a `WebSearchSource` without the URL that every source must carry.

Cancellation is classified by the type of the rejection: only a `DOMException` named `AbortError` maps to `WEB_ABORTED`. `fetch` and the body read reject with the signal's own reason, so a cancellation that carries a reason surfaces as `WEB_PROVIDER_ERROR` with the diagnosis `SearXNG request failed — is SearXNG running at <base>? Error: …`. Such reasons are common: `Agent.cancel()` aborts with an `AgentCancelCause` such as `{ kind: 'user' }` when the user stops a turn, `squid-tool-call-timeout-policy` arms an `squid-timeout` `TimeoutReason`, and `squid-tool-web` aborts sibling queries with the first query's failure. The tool registry keeps a tool's own error result when its caller cancels, so a stopped turn records that misleading text as the `web_search` result, and direct `ctx.web.search()` callers receive a provider fault instead of a cancellation.

Every request also sends the hardcoded header `user-agent: SQUID/0.2.1`. It names the product and a version that already differs from the package version (`0.2.1-alpha.2`), and no configuration can change it; [spec 0002](../privacy/0002-user-data-privacy-by-default.md) removed the same product naming from `web-fetch-http`. The JSDoc of `SEARXNG_DEFAULT_CATEGORIES` also promises a per-request `searchCategories` override that does not exist.

## Goals

- Validate the SearXNG JSON body at the wire boundary, so a body without SearXNG's `results` array fails as `WEB_PROVIDER_ERROR` and no source leaves the provider without a URL.
- Classify every rejection that happens while the caller's signal is aborted as `WEB_ABORTED`, whatever reason the signal carries, and keep that reason as the error's `cause`.
- Replace the hardcoded `user-agent` with a validated `userAgent` config field whose default names neither the product nor its version.
- Make the `SEARXNG_DEFAULT_CATEGORIES` JSDoc describe how categories are chosen.

## Non-goals

- Reading non-string SearXNG answers, `infoboxes`, or `suggestions`.
- Per-request categories, language, or other SearXNG search parameters.
- Rejecting HTTP redirects: the request carries no credential, so `packages/web/AGENTS.md` does not require it.
- The same cancellation fix in `squid-web-search-exa` and `squid-web-search-perplexity`, which list the error-type classification as a known limitation.

## User-visible behavior

- A search against a base URL that answers 2xx JSON without SearXNG's `results` array fails with `SearXNG returned an unprocessable response: <detail>`, where the detail names the first invalid JSON path, instead of reporting no results.
- A result without a usable URL is dropped, like a result without a snippet.
- Stopping a turn, a tool-call timeout, or an aborted sibling query during a SearXNG search reports `SearXNG search aborted` (`WEB_ABORTED`) instead of asking whether SearXNG is running.
- SearXNG receives `user-agent: Mozilla/5.0 (compatible)` unless the deployment sets `userAgent`.

## Acceptance criteria

- **AC-1** — Given a 2xx response whose JSON body has no `results` array (`{}`, `[]`, or `null`), when a search runs, then it fails with `WEB_PROVIDER_ERROR` and the message `SearXNG returned an unprocessable response: <path>: <reason>`, where `<path>` is `results` for an object and `body` for a non-object, instead of returning an empty result.
- **AC-2** — Given a `results[]` entry that is not an object, or whose `url`, `title`, `content`, or `publishedDate` is present with a type other than string or `null`, when a search runs, then it fails with `WEB_PROVIDER_ERROR` and the message names that entry's JSON path, such as `results.1.content`.
- **AC-3** — Given a `results[]` entry with a non-blank `content` but an absent, `null`, or blank `url`, when a search runs, then that entry produces no source, and every returned source has a non-blank URL.
- **AC-4** — Given entries whose `title` or `publishedDate` is `null`, and an `answers[]` that holds non-string entries before a non-blank string, when a search runs, then the body is accepted, those sources omit `title` and `publishedAt`, and the first non-blank string answer becomes `content`.
- **AC-5** — Given a caller signal aborted with a custom reason (an `squid-timeout` `TimeoutReason` or an `AgentCancelCause`) before or while the request is in flight, when the search settles, then it fails with `WEB_ABORTED` and the message `SearXNG search aborted`, and the error's `cause` is that reason.
- **AC-6** — Given a caller signal aborted with a custom reason while the response body is read, when the search settles, then it fails with `WEB_ABORTED` and the error's `cause` is that reason.
- **AC-7** — Given a signal that is not aborted, when the instance is unreachable, then the search fails with `WEB_PROVIDER_ERROR` and the message names the base URL.
- **AC-8** — Given a plugin config without `userAgent`, when a search runs, then the request's `user-agent` header is `Mozilla/5.0 (compatible)`; given `userAgent: <value>`, the header is that value.
- **AC-9** — Given a `userAgent` that is not a valid HTTP header value, such as one containing a line break, when the plugin loads, then loading fails with an error naming `userAgent`, and no SearXNG provider is registered.

## Contracts

- `SearXNGSearchProviderOptions` gains a required `userAgent: string`; the plugin resolves it from config.
- Plugin `Config` gains `userAgent?: string` (schemastery `string`) with default `Mozilla/5.0 (compatible)`, exported as `SEARXNG_DEFAULT_USER_AGENT`. A value that is not a valid HTTP header value fails plugin load. No launch-environment variable sets it.
- `SearXNGResponse.results` becomes required. `SearXNGResult` declares only the fields the mapping reads (`url`, `title`, `content`, `publishedDate`), each a string, `null`, or absent; `answers` becomes `readonly unknown[]`. The unread fields (`query`, `number_of_results`, `suggestions`, `infoboxes`, `thumbnail`, `engine`, `score`) leave the wire types.
- `mapSearXNGResult()` returns `undefined` for an entry without a non-blank `url`.
- Error codes are unchanged. Message texts are unchanged, except that `SearXNG returned an unprocessable response: <error>` also reports JSON validation failures.
- Session log: no new events. The `web_search` tool result text changes only as described under user-visible behavior.
- Package dependencies: `zod` (`^4.4.3`, the workspace version) for the JSON validation, and `@squidharness/squid-timeout` as a dev dependency for tests.

## Design

The provider validates the parsed body with a zod schema covering exactly the fields the mapping reads. The schema is typed `z.ZodType<SearXNGResponse>`, so the compiler checks it against the wire types in `src/types.ts`. A body without a `results` array, an entry that is not an object, or a read field with another type fails the search, because the body does not follow SearXNG's JSON format. An absent, `null`, or blank `url` only means the entry cannot become a source: the mapping drops it, as it drops entries without a snippet, so one link-less entry cannot fail the whole search. `answers[]` stays `unknown[]` and only non-blank strings are read, so an answer format the mapping does not read cannot fail a search.

JSON parsing and validation run in separate steps, so a validation failure is not reported as a parse failure. The validation message names the first issue's JSON path and zod's message, such as `results: Invalid input: expected array, received undefined`; reporting one issue bounds the message length when many entries fail.

Cancellation is classified by the signal's state, as in `squid-web-fetch-http`: a rejection while the caller's signal is aborted becomes `WEB_ABORTED` with the signal's reason as `cause`, as in `squid-web-search-deepseek`, so a caller can recover a `TimeoutReason` with `timeoutOf()`. A rejection while the signal is not aborted keeps its provider-error classification, even a bare `AbortError`: the caller did not cancel, so the search failed.

The `user-agent` follows `squid-web-fetch-http` after spec 0002: a config field with the generic default `Mozilla/5.0 (compatible)`. `apply()` checks the value with the platform `Headers` class, so a bad value fails at load instead of failing every search with the "is SearXNG running" diagnosis.

Alternatives considered:

- Hand-written type guards, like the result-metadata narrowing in `squid-tool-web`. Rejected: the workspace already uses zod for wire validation, and it reports the failing JSON path without owned parsing code ([dependency policy](../../.agents/notes/implemented/process/2026-07-26-dependencies-over-hand-rolling.md)).
- Failing the whole body when one entry lacks a URL. Rejected: a single link-less entry would fail every search that returns it.
- Also mapping a bare `AbortError` while the signal is not aborted to `WEB_ABORTED`, as `squid-web-search-deepseek` does. Rejected: that abort did not come from the caller, and a caller that routes on `WEB_ABORTED` as its own cancellation would not see the failure.
- Dropping the `user-agent` header and sending the runtime default. Rejected: the value would then follow the Node.js release and could not be changed for a proxy or limiter that filters on it.
- Deriving the header from the package version. Rejected: it keeps the product and version identification that spec 0002 removed from web requests.

## Risks and mitigations

- A SearXNG release that changes the type of a read field fails every search → the message names the field's JSON path, and the README lists the validated fields.
- A SearXNG limiter or proxy that filters on `user-agent` blocks the generic default → `userAgent` is configurable.

## Rollout

No release contains this package yet, so no upgrade guide is needed; `userAgent` is an additive config field.

## Implementation plan

1. `src/types.ts`: reduce the wire types to the validated fields.
2. `src/provider.ts`: zod validation, URL-less entry drop, signal-based cancellation, the `userAgent` option, and the corrected categories JSDoc.
3. `src/index.ts`: the `userAgent` config field, its default, and the load-time header check.
4. `tests/searxng.spec.ts`: tests named with each criterion ID.
5. README pair: update the failure and request-flow descriptions, the field table, Model Experience, and Known Limitations, then re-record the pairing.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/web/web-search-searxng/tests/searxng.spec.ts` | ☑ |
| AC-2 | `packages/web/web-search-searxng/tests/searxng.spec.ts` | ☑ |
| AC-3 | `packages/web/web-search-searxng/tests/searxng.spec.ts` | ☑ |
| AC-4 | `packages/web/web-search-searxng/tests/searxng.spec.ts` | ☑ |
| AC-5 | `packages/web/web-search-searxng/tests/searxng.spec.ts` | ☑ |
| AC-6 | `packages/web/web-search-searxng/tests/searxng.spec.ts` | ☑ |
| AC-7 | `packages/web/web-search-searxng/tests/searxng.spec.ts` | ☑ |
| AC-8 | `packages/web/web-search-searxng/tests/searxng.spec.ts` | ☑ |
| AC-9 | `packages/web/web-search-searxng/tests/searxng.spec.ts` | ☑ |
