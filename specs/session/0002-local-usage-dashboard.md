# 0002 — Local usage dashboard

| Field | Value |
| --- | --- |
| Status | approved |
| Area | session (new session-usage; session-projection, session-projection-cache, session-controller, token-meter, api-remotes; client ui-primitives, ui-chat, new ui-settings-usage) |
| Owner | henriqqw |
| Created | 2026-12-14 |
| Related | [spec session/0001](0001-conversation-actions.md), [spec privacy/0002](../privacy/0002-user-data-privacy-by-default.md), [privacy](../../docs/privacy.md) |

## Problem

The product reports token usage only inside one conversation: the composer pills read the Session's `tokenUsage` and `sessionStats` projections, and each completed turn shows its own usage panel. Nothing aggregates across conversations, so a user cannot see how many tokens they used today or this week, which models used them, how much of the prompt the provider served from cache, or on how many days they worked with the agent.

The per-Session figures cannot simply be summed. A forked conversation, including the ones that edit and rewind create, repeats its parent's prefix, and both `tokenUsage` and `sessionStats` fold that inherited prefix again (`packages/llm/token-meter/src/usage-projection.ts:121`, `packages/session/session-stats/src/projection.ts:117-129`), so a sum counts the parent's usage once per fork.

## Goals

- A **Usage** section in Settings that aggregates usage across every local Session, computed on the Host from Session logs without network access.
- Per-model input, output, reasoning, cache-read, and cache-write tokens, with each provider-reported attempt counted once and inherited fork prefixes excluded.
- Today and this-week totals, an 84-day heatmap, and the current and best streaks of active days, in the user's time zone.
- Cache-hit share, average output tokens per second, and average time to first token, with each formula stated in the UI.

## Non-goals

- Cost or price estimates: they would need a remote price list or a hard-coded price table.
- Usage that no Session log records: model calls outside the agent loop and compaction (for example title generation) and failed compaction calls log no usage, so they are not counted.
- Changing the per-Session pills or the turn usage panel: they keep folding inherited prefixes and keep their cache-hit formula.
- Export, workspace or date-range filters, budgets, and alerts.
- A pt-BR dictionary: the section ships the zh and en dictionaries that every client package has.

## User-visible behavior

Settings gains a **Usage** section after Agent presets. The section exists only while the Host serves the `usage` Remote namespace. All days are local days in the browser's time zone, and a week starts on Monday.

- **Totals**: Today and This week show total tokens and the number of requests.
- **Heatmap**: 84 day cells ending today, in 12 week columns. Each cell has level 0 (no usage) or 1–4, and its accessible name gives the date and total tokens.
- **Streaks**: Current streak and Best streak, in active days.
- **Models**: one row per provider and model, with requests and input, output, reasoning, cache-read, cache-write, and total tokens. Compaction calls form a separate row for the model that wrote the summary. Reasoning shows "—" when no request in the row reported it, which is every row today.
- **Efficiency**: Cache hit, Output speed (tokens/s), and Time to first token, overall and per model. Each shows "—" when nothing was measured, and a tooltip states its formula.
- **Indexing**: while conversations without a stored usage index are read in the background, the section shows "Indexing N conversations…" and fills in as each one finishes. Conversations that could not be read are counted in a notice.
- Deleting a conversation removes its usage from the section. Archiving does not.

## Acceptance criteria

- **AC-1** — Given a Session whose log holds a successful attempt, a failed attempt retried in the same step, and a duplicate settlement of one attempt, when the ledger folds it, then every model row counts each attempt's input, output, reasoning, cache-read, cache-write, and total tokens exactly once, the failed attempt is attributed to the route of the latest `request/header`, and an attempt without valid usage increments only the unmeasured count.
- **AC-2** — Given a forked Session whose inherited prefix contains usage, when the summary aggregates the parent and the fork, then the inherited usage is counted once, in the parent, and the fork contributes only events at or after its inherited cut.
- **AC-3** — Given usage in UTC hours that fall on different local days of the requested time zone, when the summary is requested for that zone and instant, then Today covers the local day of the instant and This week covers Monday 00:00 local through that day; in a zone with a :30 or :45 offset, each UTC hour counts toward the local day that contains its first minute.
- **AC-4** — Given usage on some days of the window, when the summary is requested, then the heatmap lists `heatmapDays` consecutive local days ending today, days without usage have level 0, and every other day has level 1–4 by the quartile rule in Contracts.
- **AC-5** — Given active days, when the summary is requested, then the current streak counts the consecutive active days ending today, or ending yesterday when today has no usage yet, and the best streak is the longest such run in the whole history.
- **AC-6** — Given usage with and without cache reads, when the cache hit is shown, then it equals cacheRead / (input + cacheRead) over the shown scope, and it shows "—" when that denominator is zero.
- **AC-7** — Given steps with a recorded first token and reported output tokens, when speed and latency are shown, then output speed is Σ decode output tokens / Σ decode seconds and time to first token is Σ (first token − step start) / measured steps, as the chat defines them, and each shows "—" when nothing was measured.
- **AC-8** — Given stored Sessions without a current usage index, when the summary is requested, then it returns without waiting for them, reports them as `pending`, indexes them in the background at most `backfillConcurrency` at a time, emits `usage/updated` after each one, and neither the Host nor the browser sends a request off the machine.
- **AC-9** — Given a Session with usage, when it is deleted, then the next summary excludes its usage and an open Usage section refreshes.
- **AC-10** — Given the zh or en locale, when the Usage section renders, then every visible string, accessible name, and tooltip comes from the section's typed dictionaries.
- **AC-11** — Given a `compaction/summary` event that carries usage, when the ledger folds it, then its tokens count in the totals, the heatmap, and the streaks, and appear in a compaction row for the event's provider and model.

## Contracts

**Projection unit `usageLedger`** (new, host-only: no `wire` view, `stateVersion: 1`), registered on `ctx.sessionProjections` by `@squidharness/squid-session-usage`:

- `init(header, inheritedEventCount)` stores the cut, and `apply` counts only events with `seq >= inheritedEventCount`, as `userQuestions` does (`packages/interaction/user-questions/src/projection.ts:319-325`). Route and step tracking also read inherited events, so the first child-owned attempt has a route.
- Rows are keyed by the UTC hour of the settling event (`floor(event.time / 3_600_000)`), kind (`chat` | `compaction`), provider, and model. Each row holds `requests`, `unmeasured`, `inputTokens`, `outputTokens`, `totalTokens`, `cacheReadTokens`, `cacheWriteTokens`, `reasoningTokens`, `reasoningRequests`, `ttftMs`, `ttftSteps`, `decodeMs`, and `decodeTokens`.
- An attempt is one usage-bearing settlement, read as `tokenUsage` reads it (`packages/llm/token-meter/src/usage-projection.ts:81-86`): `assistant/message` (its `usage`, else the stream's last usage chunk) or `assistant/attempt` (the stream's last usage chunk).
- The token-meter attempt normalizer validates every sample. A sample it rejects, or an attempt without a sample, increments `unmeasured` and nothing else.
- A second settlement for the same `(turn, step)` before `llm/retry-started` replaces the first instead of adding to it, and `llm/retry-started` closes the slot so the retried attempt adds, as in `tokenUsage` (`usage-projection.ts:117-150`). A replacement subtracts from the row it was added to, which can be an earlier hour.
- Route: `assistant/message` uses `message.source` (`packages/llm/token-meter/src/turn-usage.ts:72-75`). `assistant/attempt` carries no route (`packages/core/session/src/types.ts:350-355`), so it uses `header.config.provider` and `header.config.model` of the latest `request/header` (`types.ts:386-395`, `packages/llm/llm/src/call-config.ts:31-34`). With neither, the row has no provider or model and is shown as unknown.
- An absent cache bucket counts as 0, as in `tokenUsage` (`usage-projection.ts:21-26`). Both shipped adapters omit a cache bucket that is zero or unreported (`packages/llm/llm-pi-ai/src/stream.ts:18-32`, `packages/llm/llm-deepseek/src/translate.ts:34-43,159`).
- Reasoning counts only when reported, and `reasoningRequests` records how many requests reported it. No shipped adapter reports it today: pi-ai folds reasoning into output, and the DeepSeek Messages adapter maps only input, output, and the two cache buckets.
- A `compaction/summary` with `usage` adds one request to the `compaction` row of its `provider` and `model` (`packages/compaction/compaction/src/types.ts:34-53`). It carries no stream, so it adds no timing.
- Timing follows `sessionStats` (`packages/session/session-stats/src/projection.ts:130-166`) and the chat readings (`packages/client/ui-chat/src/client/contract/turn-metrics.ts:34-43`): time to first token is `step/start` → first token delta (`assistantStreamFirstTokenTime`, `packages/llm/llm/src/assistant-stream.ts:333-341`), recorded when the step's `assistant/message` lands. Decode is first token → message time, added with the message's `usage.outputTokens` when the message reports it. Both go to the message's row.

**Token-meter export**: `@squidharness/squid-token-meter` exports the attempt normalizer that is private today (`normalizeUsage`, `turn-usage.ts:81-124`) as `normalizeAttemptUsage(usage)`, which returns the validated counts or `undefined`. `deriveTurnTokenUsage` keeps using it, so turn disclosures do not change.

**Projection read faces** (additive, zero I/O):

- `SessionProjectionRegistry.stateOfCheckpoint(checkpoint, key)` returns the schema-validated state of a version-matching row, or `undefined`. It complements `viewCheckpoint`, which skips host-only units (`packages/session/session-projection/src/index.ts:449-470`).
- `SessionProjectionCache.cachedState(meta, key)` applies the lifecycle-identity check of `cachedSnapshot` (`packages/session/session-projection-cache/src/index.ts:161-169`) and then `stateOfCheckpoint`.

**Remote namespace `usage`**: `UsageService extends TypertRemoteService`, with methods declared as `@Remote('name')` like `ScheduleService` (`packages/schedule/schedule/src/index.ts:99,284-293`).

- `summary(request: { timeZone: string; asOf: number }, signal?: AbortSignal): Promise<UsageSummary>`. `timeZone` is an IANA name that `Intl.DateTimeFormat` accepts, and `asOf` is the client's current epoch milliseconds. An invalid value rejects with `gateway/bad-request`; an abort rejects with `gateway/cancelled`.
- `UsageSummary` fields: `today`, `week`, and `allTime` (`UsageTotals`, the row counters summed); `models` (`UsageModelRow[]`: optional `provider` and `model`, `kind`, and the `UsageTotals` fields, ordered by total tokens descending); `heatmap` (`{ date: string; totalTokens: number; level: 0 | 1 | 2 | 3 | 4 }[]`, `date` as local `YYYY-MM-DD`); `streak` (`{ current: number; best: number }`); and `index` (`{ sessions: number; pending: number; failed: number }`).
- The Host returns counters, not ratios; the client derives cache hit, speed, and time to first token and decides each "—".
- Days: each UTC hour belongs to the local date, in `timeZone`, of its first minute. This is exact while the zone's offset is a whole number of hours and can move up to 45 minutes of usage across local midnight in :30 and :45 zones. An active day has total tokens > 0.
- Heatmap levels: over the window's days with usage, let q1, q2, and q3 be the nearest-rank 25th, 50th, and 75th percentiles of their totals; a day's level is 4 when its total is ≥ q3, 3 when ≥ q2, 2 when ≥ q1, and 1 otherwise. A single day with usage has level 4, and equal totals share a level.

**Host events**:

- `'usage/updated'(): void`, `@mode emit`, added to `API_REMOTE_FORWARDED_EVENTS` (`packages/api/remotes/src/remote-events.ts:20-48`) like `schedule/changed` (`packages/schedule/schedule/src/types.ts:473-480`). It is emitted after a live Session's `turn/end` when its ledger changed, after a standalone compaction's `compaction/end`, after each background-indexed Session, and after a deletion. Clients refetch; the event carries no payload.
- `'api-session/deleted'(sessionId: SessionId): void`, `@mode emit`, Host-only (not forwarded), emitted by `session.delete` after every store forgot the Session (`packages/api/session-controller/src/commands.ts:226-259`). Deletion emits nothing today, and `api-session/removed` fires only when a live Session is disposed (`packages/api/session-controller/src/index.ts:180-182`).

**Config** of `@squidharness/squid-session-usage`:

| Field | Type | Default | Validation |
| --- | --- | --- | --- |
| `backfillConcurrency` | integer | 2 | 1–16; stored Sessions read at once while indexing |
| `heatmapDays` | integer | 84 | 7–371 and a multiple of 7; heatmap length in local days |

**Session log**: no new event and no format change. The projection-cache record gains a `usageLedger` row; rows are disposable and versioned by `stateVersion`, so neither the record schema nor the domain version changes.

**Client**:

- `@squidharness/squid-client-ui-primitives` exports locale-free token helpers moved from `packages/client/ui-chat/src/client/chat/token-format.ts`: a compact-count bucket (value text plus `units`, `thousands`, or `millions`), digit groups, and the cache-hit percent text. Words and separators stay in each plugin's dictionary, as with `relativeTime` (`packages/client/ui-primitives/src/relative-time.ts:1-7`), because the current helpers take the chat locale seat (`token-format.ts:1,9,23`).
- `@squidharness/squid-client-ui-settings-usage` registers the `settings.section` entry `usage` at order 30 (after `agent-presets` at 20) and the `settings.usage` locale namespace.

## Design

**Packages and capability seams.** The new Host package `packages/session/session-usage` (`@squidharness/squid-session-usage`) is mounted in `packages/bundle/web-app/cordis.patch.yml` beside `session-stats`. It injects `sessionProjections`, `sessionProjectionCache`, `sessionQuery`, and `sessions`, so a composition missing one fails at load. The projection seam keeps its roles: `ProjectionDefinition` is the definition, the `usageLedger` unit the provider, and `UsageService` the consumer. The Remote seam is the `usage` types in the package's `./client` type face, `UsageService` as provider, and `ui-settings-usage` as consumer.

**Summary data flow** (no log read):

1. `sessionQuery.listSessions(signal)` lists live and stored Sessions by header.
2. A live Session supplies its ledger through `sessionProjections.stateOf(session, 'usageLedger')`, whose cell the registry drives on every committed event.
3. A stored Session supplies it through `sessionProjectionCache.cachedState(header, 'usageLedger')`, the zero-I/O read that `session.list` performs for its projection column (`packages/api/session-controller/src/list.ts:291-312`).
4. A Session with neither is counted as `pending` and queued for indexing.
5. The service keeps each Session's ledger in memory by state reference and a generation that changes when any ledger changes or a Session leaves. Aggregates are memoized per `(timeZone, local date of asOf, generation)`; a memoized aggregate converts every UTC-hour row to a local day once.

**Indexing.** The first summary starts a queue; nothing indexes at boot. The queue reads `backfillConcurrency` Sessions at a time with `sessionQuery.observeSession(id, { signal, projectionMode: 'none' })` (`packages/session-query/session-query/src/index.ts:134-145`), folds `usageLedger` from the observation, and refreshes the stored record with `sessionProjectionCache.coldSnapshot(header, inheritedEventCount, events)` (`packages/session/session-projection-cache/src/index.ts:274-306`), so the next read after a restart is zero-I/O. A failed read marks the Session `failed` until it changes or the Host restarts. Subagent children and archived Sessions are Sessions and are counted; a deleted Session leaves through `api-session/deleted` and through the listing of the next summary.

**Freshness.** The projection cache writes each live Session's record at creation, at every `turn/end`, at disposal, and on the composition's count and interval throttles (base bundle: 200 events and 5000 ms, `packages/bundle/base/cordis.patch.yml:192-196`; write path `packages/session/session-projection-cache/src/index.ts:311-349`). A header carries no log length (`packages/core/session/src/types.ts:94-131`), so a stored row that a crash left behind its log is not detectable without a log read. It lags by at most the turn that was running and is replaced the next time the Session is opened.

**Client.** `packages/client/ui-settings-usage` copies the file layout of `ui-settings-agent-loop` (entry, card component, card controller, `locales.ts`; `apply`, `controller`, and `card` specs) but registers into `settings.section` as `ui-settings-models` does (`packages/client/ui-settings-models/src/client/index.ts:138-148`); `ui-settings-agent-loop` itself registers into the Plugins page's `plugins.item` (`packages/client/ui-settings-agent-loop/src/client/index.ts:47-49`).

- The section is registered while `remote.usage` is served, so a composition without the Host package shows no Usage section.
- The controller sends `Intl.DateTimeFormat().resolvedOptions().timeZone` and `Date.now()`, refetches on `usage/updated` and `connection/reset` with at most one request in flight and one queued, and derives the ratios.
- The package imports only ui-primitives, its own modules, and type faces; it may not import ui-chat internals (`packages/client/AGENTS.md:35-37,151`).
- Copy lives in typed zh and en dictionaries (`packages/client/AGENTS.md:117`). The cache-hit tooltip states `cache read ÷ (input + cache read)` and that the chat pill also counts cache writes.
- New-package wiring: the `tsconfig.client.json` reference, a web-app `cordis.patch.yml` row, and a web-app `package.json` dependency (`packages/client/AGENTS.md:138-147`).

**Cache-hit formula.** The chat pill divides cache reads by input + cache read + cache write (`packages/client/ui-chat/src/client/chat/StatsPills.tsx:108-120`), and the turn panel divides by the exact prompt total (`packages/client/ui-chat/src/client/chat/TurnUsagePanel.tsx:34-36`). The dashboard divides by input + cache read, as approved for this feature; the tooltip keeps the difference visible.

**Privacy** ([docs/privacy.md](../../docs/privacy.md)). The Host reads only local Session logs and the projection cache. Neither package fetches, calls `productAnalytics` (not mounted in the Web app, spec privacy/0002 AC-2), or loads price lists, and `packages/bundle/web-app/tests/privacy.spec.ts` keeps passing.

**Alternatives considered.**

- A client-visible (`wire`) `usageLedger` read through the existing `cachedSnapshot` faces, as the plan proposed: rejected, because both faces serve only `wire` units (`packages/session/session-projection/src/index.ts:363-381`) and `session.list` and live projection frames send every `wire` unit to the browser (`packages/api/session-controller/src/list.ts:299,305`, `packages/api/session-controller/src/control.ts:67`), so each list row would carry its Session's hourly ledger.
- Summing `tokenUsage`: it has no route, hour, or fork cut.
- A separate storage domain for ledgers: it duplicates the projection cache's write path and invalidation.
- The Host clock for "today": `asOf` from the client makes the summary deterministic for tests and matches the user's day when the Host and browser clocks differ.
- Detecting deletion only by listing Sessions on the next summary: an open Usage section would keep showing the deleted Session's usage, so `session.delete` emits `api-session/deleted`.
- Weeks starting on Sunday: a Monday start (ISO 8601) gives the zh and en sections one week definition.
- Heatmap levels as fractions of the busiest day: one heavy day would put every other day at level 1, while quartiles spread the levels across the days with usage.
- Resetting the current streak at local midnight: it would read 0 every morning until the first request.
- Compaction merged into its model's row: it would hide how much of a model's usage summarization caused.
- Indexing kept only in memory: every Host restart would read every log without a stored index again on the first summary.

## Risks and mitigations

- The first summary after the upgrade reads every stored log → indexing starts only when the section opens, runs `backfillConcurrency` at a time, reports `pending`, and writes back, so each log is read once.
- A cold observation appends in-memory closers for an interrupted final turn (`packages/session-query/session-query/src/cold-read.ts:8-17`), so a write-back can cover closers that are not yet stored, and `coldSnapshot` has no production caller today → P8 adds a test that the record written for a crashed Session equals the record its next live open writes; if it does not, indexing keeps such a Session's ledger in memory and skips the write-back.
- Ledger state grows with active hours: a Session active 8 hours a day for a year holds about 3,000 rows per model → accepted; the user guide states it.
- :30 and :45 offsets shift up to 45 minutes of usage across local midnight → stated in the user guide and in AC-3.
- The dashboard and the chat pill show different cache-hit values → the tooltip states both formulas.
- A forked conversation shows its parent's usage in its own pills but not in the dashboard → the user guide explains the fork exclusion.

## Rollout

Ships in the `web-app` composition without a flag. Every API change is additive, so no upgrade guide is needed. P8 adds the user guide page `docs/user/guide/usage.md` (EN/ZH) and the Agent Note `.agents/notes/implemented/feature/2026-12-14-local-usage-ledger.md`.

- **P7** — move the token formatters into ui-primitives with no visual change in Web replay.
- **P8** — the Host package, the token-meter export, the projection read faces, `api-session/deleted`, and the `usage/updated` forwarding entry.
- **P9** — the client package and the Web end-to-end test (depends on P7 and P8).

## Implementation plan

1. P7: ui-primitives token helpers with tests; ui-chat maps them to its dictionary; `packages/client/ui-chat/tests/chat-stats.client.spec.tsx` and `turn-metrics.client.spec.ts` follow the move; `SQUID_SNAPSHOT=replay pnpm run test:web` reports no diff.
2. P8: `normalizeAttemptUsage` export; `stateOfCheckpoint` and `cachedState` with tests; `api-session/deleted` with a test in `packages/api/session-controller/tests/session-delete.host.spec.ts`; the `session-usage` package (unit, service, Config, README EN/ZH) with the AC tests below; the web-app Host row; the forwarding entry; the Agent Note and user guide page.
3. P9: `ui-settings-usage` with its tests; `apps/web/tests/usage-dashboard.e2e.ts` with expected ARIA in `apps/web/tests/expected/usage-dashboard/ui.expected.md`. Its seeds are generated, like `apps/web/tests/stats-paged-history.e2e.ts`, so the expected output stays owner-local ([snapshot ownership](../../snapshots/AGENTS.md)): a parent Session with a retried attempt and a compaction summary, a fork made through `session.fork`, and a Session on another model without cache buckets. The test pins the browser clock and time zone and asserts that every request stays on the local origin.

## Verification

Gates for P8 and P9: `pnpm run typecheck`, `pnpm run lint`, `pnpm run duplication`, the focused package tests, `pnpm run test:coverage` (100% per file), `pnpm run doc-sync`, `pnpm run build`, `pnpm run hygiene`, `pnpm run gen-cordis-catalog`, and `pnpm run gen-config-catalog`. Client gates: `pnpm run test:gui`, `SQUID_SNAPSHOT=replay pnpm run test:web`, `pnpm run verify-client-ui-i18n`, and `pnpm run gen-client-catalog`. Persistence review for the new unit: `pnpm run gen-persistence-catalog` and `pnpm --silent run verify-persistence-changes --json` report no Session type change, and no projection-cache fixture is needed because the record schema and domain version do not change.

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/session/session-usage/tests/ledger.spec.ts` | ☐ |
| AC-2 | `packages/session/session-usage/tests/ledger.spec.ts` (inherited cut), `packages/session/session-usage/tests/service.host.spec.ts` (parent and fork), `apps/web/tests/usage-dashboard.e2e.ts` | ☐ |
| AC-3 | `packages/session/session-usage/tests/summary.spec.ts` (UTC, `America/Sao_Paulo`, `Asia/Kolkata`) | ☐ |
| AC-4 | `packages/session/session-usage/tests/summary.spec.ts` (levels), `packages/client/ui-settings-usage/tests/card.client.spec.tsx` (grid) | ☐ |
| AC-5 | `packages/session/session-usage/tests/summary.spec.ts` | ☐ |
| AC-6 | `packages/client/ui-settings-usage/tests/card.client.spec.tsx`, `packages/client/ui-primitives/tests/token-format.client.spec.ts` | ☐ |
| AC-7 | `packages/session/session-usage/tests/ledger.spec.ts` (timing counters), `packages/client/ui-settings-usage/tests/card.client.spec.tsx` | ☐ |
| AC-8 | `packages/session/session-usage/tests/service.host.spec.ts` (pending, concurrency, push, no fetch), `apps/web/tests/usage-dashboard.e2e.ts` (local origin only) | ☐ |
| AC-9 | `packages/session/session-usage/tests/service.host.spec.ts`, `packages/api/session-controller/tests/session-delete.host.spec.ts`, `packages/client/ui-settings-usage/tests/controller.client.spec.ts` | ☐ |
| AC-10 | `packages/client/ui-settings-usage/tests/card.client.spec.tsx` (zh and en), `pnpm run verify-client-ui-i18n` | ☐ |
| AC-11 | `packages/session/session-usage/tests/ledger.spec.ts` (compaction row) | ☐ |
