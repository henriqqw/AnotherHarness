# 0003 — Web search vendor providers: cancellation and attribution

| Field | Value |
| --- | --- |
| Status | implemented |
| Area | web (`ah-web-search-exa`, `ah-web-search-perplexity`, `ah-web-search-deepseek`, `ah-web-fetch-http` docs) |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [spec 0002](0002-searxng-response-handling.md) (SearXNG cancellation and `user-agent`), [privacy spec 0002](../privacy/0002-user-data-privacy-by-default.md), [app attribution](../../docs/subsystems/llm-streaming.md#appidentity--app-attribution) |

## Problem

`ah-web-search-exa` and `ah-web-search-perplexity` classify cancellation by the type of the rejection: only a `DOMException` named `AbortError` maps to `WEB_ABORTED`. `fetch` and the body read reject with the signal's own reason, so a cancellation that carries a reason surfaces as `WEB_PROVIDER_ERROR` with `Exa search request failed: …` or `Perplexity search request failed: …`. `Agent.cancel()` aborts with an `AgentCancelCause` such as `{ kind: 'user' }` when the user stops a turn, `ah-tool-call-timeout-policy` arms an `ah-timeout` `TimeoutReason`, and `ah-tool-web` aborts sibling queries with the first query's failure. Both READMEs list this as a known limitation.

The Exa, Perplexity, and DeepSeek search providers send the hand-copied header `user-agent: another-harness/0.0.1`, commented "Bump with the package version". It has drifted from the package version (`0.2.1-alpha.2`) and differs from the attribution the LLM adapters send to the same vendors (`another-harness/<version> (+<repository URL>)` from `ah-llm`'s `AppIdentity`).

`ah-web-fetch-http` sends the generic `Mozilla/5.0 (compatible)` since privacy spec 0002, but its docs still describe a product agent: the `DEFAULT_USER_AGENT` JSDoc says "an explicit product agent", and its README pair shows the default as `another-harness/…` and twice says it sends an explicit product `User-Agent`.

## Goals

- Classify every Exa and Perplexity request or body-read rejection that happens while the caller's signal is aborted as `WEB_ABORTED`, whatever reason the signal carries, and keep that reason as the error's `cause`.
- Send the shared `ah-llm` attribution `user-agent` from the Exa, Perplexity, and DeepSeek search providers, so the version cannot drift.
- Make the `ah-web-fetch-http` docs describe the generic `user-agent` it sends.

## Non-goals

- Changing `ah-web-search-deepseek` cancellation, which already uses the signal state and keeps its bare-`AbortError` fallback.
- A `userAgent` config field or white-label identity for vendor search providers.
- Changing what `ah-web-fetch-http` or `ah-web-search-searxng` send.

## User-visible behavior

- Stopping a turn, a tool-call timeout, or an aborted sibling query during an Exa or Perplexity search reports `Exa search aborted` or `Perplexity search aborted` (`WEB_ABORTED`) instead of a request failure.
- Exa, Perplexity, and DeepSeek receive `user-agent: another-harness/<release version> (+https://github.com/henriqqw/AnotherHarness)` on search requests, the value the LLM adapters already send.

## Acceptance criteria

- **AC-1** — Given a caller signal aborted with a custom reason (an `ah-timeout` `TimeoutReason` or an `AgentCancelCause`) before or while an Exa request is in flight, when the search settles, then it fails with `WEB_ABORTED` and the message `Exa search aborted`, and the error's `cause` is that reason.
- **AC-2** — Given a caller signal aborted with a custom reason while an Exa success or error body is read, when the search settles, then it fails with `WEB_ABORTED` and the error's `cause` is that reason.
- **AC-3** — Given the conditions of AC-1 and AC-2 for Perplexity, when the search settles, then it fails with `WEB_ABORTED` and the message `Perplexity search aborted`, and the error's `cause` is the signal's reason.
- **AC-4** — Given no caller signal or one that is not aborted, when the Exa or Perplexity request or success-body read rejects, including with a bare `AbortError`, then the search fails with `WEB_PROVIDER_ERROR` and the provider's existing request-failed or unprocessable-body message; a rejected error-body read keeps the HTTP error message.
- **AC-5** — Given an Exa, Perplexity, or DeepSeek search request, when it is sent, then its `user-agent` header equals `ah-llm`'s `userAgent()`, which includes the `ah-llm` package version.

## Contracts

- Error codes and message texts are unchanged.
- No configuration field, service definition, event, or Session format change.
- The `user-agent` header value sent to Exa, Perplexity, and DeepSeek changes as described under user-visible behavior.
- Package dependencies: the three providers declare `@anotherharness/ah-llm` as a peer and dev dependency, as `ah-web` and `ah-tool-web` do; Exa and Perplexity add `@anotherharness/ah-timeout` as a dev dependency for tests.

## Design

Cancellation follows spec 0002: a rejection while the caller's signal is aborted becomes `WEB_ABORTED` with the signal's reason as `cause`, so a caller can recover a `TimeoutReason` with `timeoutOf()`. A rejection while the signal is not aborted keeps its provider-error classification, even a bare `AbortError`, because the caller did not cancel.

Attribution follows the LLM adapters. Privacy spec 0002 keeps the model-provider `user-agent` because it does not identify the user. Exa, Perplexity, and DeepSeek are vendors the deployment authenticates to with its own key, so the product token adds nothing the account does not already reveal, and DeepSeek already receives the same value from `ah-llm-deepseek`. The providers spread `attributionHeaders()` from `@anotherharness/ah-llm`, whose version comes from its package manifest. The generic `Mozilla/5.0 (compatible)` stays where the endpoint is not a vendor the deployment holds an account with: fetched pages and SearXNG instances.

Alternatives considered:

- The generic `Mozilla/5.0 (compatible)`, as in `ah-web-fetch-http` and `ah-web-search-searxng`. Rejected: privacy spec 0002 keeps product attribution toward authenticated vendors, and sending a different value to DeepSeek search than to DeepSeek chat hides nothing.
- Reading each provider's own manifest version. Rejected: it copies the attribution format into three packages, and the packages release in lockstep with `ah-llm`.
- Keeping the bare-`AbortError` fallback, as `ah-web-search-deepseek` does. Rejected as in spec 0002: that abort did not come from the caller, and a caller that routes on `WEB_ABORTED` as its own cancellation would not see the failure.

## Risks and mitigations

- A vendor gateway that rejects the new `user-agent` value would fail every search → the value is the one the LLM adapters already send to these vendors' APIs.
- A standalone install without `ah-llm` → the peer dependency names it, and every harness composition that runs a search provider also loads the LLM service.

## Rollout

The change adds no configuration and keeps every error code and message, so no upgrade guide is needed.

## Implementation plan

1. `ah-web-search-exa` and `ah-web-search-perplexity` `src/provider.ts`: a `cancellationOf(signal)` helper in place of `isAbortError`, and `attributionHeaders()` in place of `USER_AGENT`.
2. `ah-web-search-deepseek` `src/provider.ts`: `attributionHeaders()` in place of `USER_AGENT`.
3. The three `package.json` files and `pnpm-lock.yaml`.
4. Tests named with each criterion ID in each provider's `tests/*.spec.ts`; the existing bare-`AbortError` tests move to real aborted signals.
5. README pairs of Exa and Perplexity (failures, request flow, Known Limitations) and of `ah-web-fetch-http` (Summary, field table, request description), plus the `DEFAULT_USER_AGENT` JSDoc; re-record each pairing.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/web/web-search-exa/tests/exa.spec.ts` | ☑ |
| AC-2 | `packages/web/web-search-exa/tests/exa.spec.ts` | ☑ |
| AC-3 | `packages/web/web-search-perplexity/tests/perplexity.spec.ts` | ☑ |
| AC-4 | `packages/web/web-search-exa/tests/exa.spec.ts`, `packages/web/web-search-perplexity/tests/perplexity.spec.ts` | ☑ |
| AC-5 | `packages/web/web-search-exa/tests/exa.spec.ts`, `packages/web/web-search-perplexity/tests/perplexity.spec.ts`, `packages/web/web-search-deepseek/tests/deepseek.spec.ts` | ☑ |
