# Agent Note: Local usage ledger as a host-only projection unit

Status: implemented

English | [中文](2026-12-14-local-usage-ledger.zh.md)

## Problem

Token usage was visible only per conversation. The `tokenUsage` and `sessionStats` projections fold a fork's inherited prefix again, so summing them across Sessions counts a parent's usage once per fork, and they keep no route or hour, so they cannot feed per-model or per-day totals. [Spec session/0002](../../../../specs/session/0002-local-usage-dashboard.md) owns the user-visible contract.

## Decision

`@squidharness/squid-session-usage` registers the host-only projection unit `usageLedger` and serves the `usage` Remote namespace. The [package README](../../../../packages/session/session-usage/README.md) owns its Config and Remote reference.

- The unit counts only events at or after the Session's inherited cut; route and step tracking also read inherited events, so a fork's first own attempt has a route.
- Rows are keyed by UTC hour, kind (`chat` | `compaction`), provider, and model, and hold counters only. The Host converts hours to local days per requested time zone; the client derives ratios.
- Attempts are normalized by the token-meter's `normalizeAttemptUsage`, the same validator `deriveTurnTokenUsage` uses, so the dashboard and turn disclosures agree on which samples are valid. A repeated settlement of one `(turn, step)` replaces the earlier one, even in an earlier hour.
- Live Sessions are read through `sessionProjections.stateOf`; stored Sessions through `sessionProjectionCache.cachedState`, a zero-I/O read of the stored checkpoint guarded by the lifecycle identity. `SessionProjectionRegistry.stateOfCheckpoint` is the registry face that serves host-only units, which `viewCheckpoint` skips.
- Sessions without a stored ledger are indexed lazily on the first summary, `backfillConcurrency` at a time, through `observeSession(..., { projectionMode: 'none' })`, and written back with `coldSnapshot`, so each old log is read once across restarts. Crash closers are deterministic, so the write-back matches what a later live resume folds.
- `session.delete` emits the Host-only `api-session/deleted` after every store forgot the Session; the service drops the Session and emits the forwarded `usage/updated`, which the client refetches on.

## Alternatives considered

**A `wire` unit read through `cachedSnapshot`.** Both existing read faces serve only `wire` units, and `session.list` and live projection frames send every `wire` unit to the browser, so each list row would carry its Session's hourly ledger.

**Summing `tokenUsage`.** It has no route, hour, or fork cut.

**A separate storage domain for ledgers.** It would duplicate the projection cache's write path and invalidation.

**Host clock for "today".** The client sends `asOf` and its time zone, which keeps summaries deterministic in tests and matches the user's day when clocks differ.

**Detecting deletion only from the next listing.** An open section would keep showing deleted usage until something else refetched.

## Consequences

The ledger grows with active hours (about 3,000 rows per model for a Session used 8 hours a day for a year). Zones with :30 or :45 offsets can shift up to 45 minutes of usage across local midnight. A stored row that a crash left behind its log lags by at most the running turn until the Session is opened again. Model calls that the Session log does not record, such as title generation, are not counted.

## Testing

`packages/session/session-usage/tests` covers attempt dedup and retries, fork cuts, compaction rows, timing, local-day bucketing in UTC, America/Sao_Paulo, and Asia/Kolkata, heatmap quartiles, streaks, lazy indexing with write-back and no network, and deletion. The registry, cache, token-meter, and session-controller packages test their new faces.
