# 0001 — Web search provider from the environment in base-backed profiles

| Field | Value |
| --- | --- |
| Status | implemented |
| Area | web (bundle/base `web` row, `docker/searxng.yml`) |
| Owner | henriqqw |
| Created | 2026-12-14 |
| Related | [squid-web](../../packages/web/web/README.md), [squid-base](../../packages/bundle/base/README.md), [squid-web-search-searxng](../../packages/web/web-search-searxng/README.md), [web capability seam note](../../.agents/notes/implemented/architecture/2026-06-24-web-capability-seam.md) |

## Problem

`squid-web` reads `$SQUID_WEB_SEARCH_PROVIDER` only when its `searchProvider` field is unset, and the base bundle's `web` row sets `searchProvider: deepseek-official`. In every base-backed profile the variable therefore cannot select a provider; it only enables the `web-search-searxng` row. A user who follows the base bundle comment or the `docker/searxng.yml` header to use a local SearXNG instance still gets DeepSeek search, with no diagnostic. A profile patch that only sets `searchProvider: searxng` fails at the first search with `WEB_PROVIDER_CONFIGURED_MISSING`, because the SearXNG row stays disabled unless `$SEARXNG_BASE_URL` is set or `SQUID_WEB_SEARCH_PROVIDER=searxng`.

## Goals

- `$SQUID_WEB_SEARCH_PROVIDER` selects the search provider in base-backed profiles, as the `squid-web` README and the `WebRuntime` contract describe.
- `SQUID_WEB_SEARCH_PROVIDER=searxng` alone switches web search to SearXNG at `$SEARXNG_BASE_URL`, or at `http://127.0.0.1:8888` when that variable is unset or empty.
- Without the variable, DeepSeek search stays the default.
- The base bundle comments, the `docker/searxng.yml` header, and the READMEs that describe SearXNG activation match the behavior.

## Non-goals

- Switching providers in a running process: the Loader evaluates the expression when it mounts or reloads the `web` row.
- `$SQUID_WEB_FETCH_PROVIDER`: the base bundle mounts one fetch provider and keeps `fetchProvider: http`.
- Changes to `squid-web` selection rules or to the SearXNG provider's request handling.

## User-visible behavior

A user starts SearXNG with `docker compose -f docker/searxng.yml up -d` and launches a base-backed profile with `SQUID_WEB_SEARCH_PROVIDER=searxng` exported or set in a `.env` file; `web_search` then queries that instance. `$SEARXNG_BASE_URL` points the provider at another instance; an empty value keeps the default address. A provider id that the profile does not mount fails each search with `WEB_PROVIDER_CONFIGURED_MISSING`, which names the id. A profile patch that replaces the `web` row's config takes precedence over the variable; a patch that pins SearXNG there also sets `disabled: false` on the `web-search-searxng` row.

## Acceptance criteria

- **AC-1** — Given a base-backed profile without `$SQUID_WEB_SEARCH_PROVIDER` or a `web` row patch, when web search runs, then DeepSeek search serves it, whether or not `$SEARXNG_BASE_URL` is set.
- **AC-2** — Given `SQUID_WEB_SEARCH_PROVIDER=searxng`, when web search runs, then the SearXNG provider serves it, querying `$SEARXNG_BASE_URL`, or `http://127.0.0.1:8888` when that variable is unset.
- **AC-3** — Given `$SQUID_WEB_SEARCH_PROVIDER` names a provider the profile does not mount, when web search runs, then it fails with `WEB_PROVIDER_CONFIGURED_MISSING` instead of using DeepSeek.
- **AC-4** — Given `$SQUID_WEB_SEARCH_PROVIDER` is set to the empty string, when web search runs, then DeepSeek search serves it.
- **AC-5** — Given a profile patch that sets `searchProvider: searxng` on the `web` row and `disabled: false` on the `web-search-searxng` row, when web search runs with `SQUID_WEB_SEARCH_PROVIDER=deepseek-official`, then SearXNG serves it.
- **AC-6** — Given `SQUID_WEB_SEARCH_PROVIDER=searxng` and `$SEARXNG_BASE_URL` set to the empty string, when web search runs, then the SearXNG provider serves it, querying `http://127.0.0.1:8888`.

## Contracts

- No service definition, type, event, or Session log change.
- Base bundle `web` row: `searchProvider` becomes a `!!js` expression over `$SQUID_WEB_SEARCH_PROVIDER` with the default `deepseek-official` for an unset or empty value; `fetchProvider` stays `http`.
- Base bundle `web-search-searxng` row: the `disabled` expression is unchanged; it enables the row when `SQUID_WEB_SEARCH_PROVIDER=searxng` or `$SEARXNG_BASE_URL` is non-empty. `baseURL` defaults to `http://127.0.0.1:8888` when `$SEARXNG_BASE_URL` is unset or empty, as that gate already treats an empty value.
- `tsconfig.base.json` gains the generated `@squidharness/squid-web-search-searxng` source alias, which source launches and source-plane tests need to load that row.

## Design

The `web` row computes its selection from the environment, as the `sandbox-policy` row in the same bundle computes `mode` from `$SQUID_PERMISSION_MODE`. The variable thus feeds `searchProvider` as the `WebRuntime` contract requires, and `squid-web` gains no second precedence rule. An empty value names no provider, so the expression treats it as unset, as the adjacent `web-search-searxng` gate treats an empty `$SEARXNG_BASE_URL`; [squid-launch-environment](../../packages/util/launch-environment/README.md) leaves that choice to each owner. The SearXNG row's `baseURL` follows the same rule: its `??` default passed an empty `$SEARXNG_BASE_URL` through as the base URL, which the provider's `available()` rejects, so `SQUID_WEB_SEARCH_PROVIDER=searxng` with that empty value would fail every search with `WEB_PROVIDER_CONFIGURED_UNAVAILABLE` although the gate treats the value as unset. A non-empty id that the profile does not mount still fails (AC-3). Removing the pin and relying on `WebRuntime`'s fallback was rejected: with DeepSeek and SearXNG both mounted and usable, an unset field selects neither and fails with `WEB_PROVIDER_AMBIGUOUS`. Keeping the pin and documenting a profile patch was rejected in favor of honoring the documented variable.

## Risks and mitigations

- A user who exports `$SQUID_WEB_SEARCH_PROVIDER` with an id the profile does not mount now gets failing searches instead of DeepSeek search. The error names the id, and the `squid-base` README documents the variable.

## Rollout

The base bundle ships the change; a launch without the variable behaves as before. No upgrade guide: no `cordis.yml`, patch, overlay, or settings key changes, and the variable keeps its documented meaning.

## Implementation plan

1. Regenerate the `tsconfig.base.json` package aliases.
2. Replace the `web` row's `searchProvider` value with the environment expression, and let the SearXNG row's `baseURL` default for an empty `$SEARXNG_BASE_URL`.
3. Correct the SearXNG comments in `packages/bundle/base/cordis.patch.yml` and the `docker/searxng.yml` header.
4. Cover AC-1 to AC-6 in `packages/bundle/base/tests/web-search-provider.spec.ts`, mounting the shipped rows through the Loader.
5. Update the `squid-base` and `squid-web` READMEs and their Chinese pairs, and the `WebRuntime.Config` JSDoc that states the environment fallback.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/bundle/base/tests/web-search-provider.spec.ts` | ☑ |
| AC-2 | `packages/bundle/base/tests/web-search-provider.spec.ts` | ☑ |
| AC-3 | `packages/bundle/base/tests/web-search-provider.spec.ts` | ☑ |
| AC-4 | `packages/bundle/base/tests/web-search-provider.spec.ts` | ☑ |
| AC-5 | `packages/bundle/base/tests/web-search-provider.spec.ts` | ☑ |
| AC-6 | `packages/bundle/base/tests/web-search-provider.spec.ts` | ☑ |
