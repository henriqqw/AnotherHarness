---
description: "Local usage aggregation across Sessions for maintainers composing or debugging the usage dashboard's Host service and its usageLedger projection unit."
kind: "package-reference"
---

# @squidharness/squid-session-usage

English | [中文](README.zh.md)

## Summary

This package aggregates provider-reported token usage across every local Session and serves it through the `usage` Remote namespace that Settings → Usage reads. It registers the host-only `usageLedger` projection unit, which folds each Session's log into hourly rows per provider and model, and it never sends a request off the machine. Use it when a composition should show totals, a day heatmap, streaks, and per-model figures for all conversations.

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

Mount the service beside the Session store, the projection registry, the projection cache, and the Session query service. Without one of them the service stays pending, so the Client shows no Usage section.

### Composition

```yaml
- name: '@squidharness/squid-session-usage'
  config:
    backfillConcurrency: 2
    heatmapDays: 84
```

| Field | Default | Meaning |
|---|---|---|
| `backfillConcurrency` | 2 | Stored Sessions read at once while indexing, 1–16 |
| `heatmapDays` | 84 | Heatmap length in local days, 7–371 and a multiple of 7 |

### The summary

`usage.summary({ timeZone, asOf, period })` takes an IANA time zone, the client's current epoch milliseconds, and an optional `period` of `7d`, `30d`, `84d` (the default), or `all`. It returns today, this-week (Monday 00:00 local through today), and all-time totals; the `periodTotals` of the last 7, 30, or 84 local days ending today, or of every day; one row per kind (`chat` or `compaction`), provider, and model within that period; `heatmapDays` local days with levels 0–4; the current and best streaks of active days; and the index coverage (`sessions`, `pending`, `failed`). The Host returns counters only. Clients derive cache hit, output speed, and time to first token from them.

An unknown zone or period or an invalid instant rejects with `gateway/bad-request`, and an aborted call with `gateway/cancelled`. The Host emits `usage/updated` after a live Session's turn or standalone compaction changed its ledger, after each indexed Session, and after a deletion; clients refetch.

### Failures and recovery

A Session whose log cannot be read is counted as `failed` until the Host restarts. A failed write of the stored index is logged and costs a later re-read; the summary is unaffected.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The ledger is a pure fold registered on `ctx.sessionProjections` without a wire view, so `session.list` and projection frames never carry it to the browser. The projection cache stores its rows with every other unit, so a stored Session is read without its log. A forked Session's unit starts at its inherited cut, so a parent's usage is counted once, in the parent.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `UsageService`: unit registration, the `usage.summary` method, background indexing, and `usage/updated` |
| [`src/ledger.ts`](src/ledger.ts) | The `usageLedger` fold: attempt settlement and replacement, routes, timing, compaction rows |
| [`src/summary.ts`](src/summary.ts) | Local days, the Monday week, periods, quartile heatmap levels, streaks, and model rows |
| [`src/types.ts`](src/types.ts) | Request and summary fields and the `usage/updated` event |

### Read ladder

For each listed Session the service reads, in order: the live registry cell, the ledger it kept in memory (indexed, or the final ledger at disposal), and the stored projection-cache row. A Session with none of them is `pending`. The first summary starts a queue that observes `backfillConcurrency` Sessions at a time, folds the ledger, and refreshes the stored record through `coldSnapshot`. Aggregates are memoized per time zone and local date while no ledger reference changed.

### Fold rules

- An attempt is one usage-bearing `assistant/message` or `assistant/attempt`. The token-meter normalizer validates its sample; a rejected or missing sample increments `unmeasured` only.
- A second settlement of the same step before `llm/retry-started` replaces the first, even in an earlier hour.
- `assistant/message` uses its message route; `assistant/attempt` uses the latest `request/header` route. A row without either has no provider or model.
- Rows key on the UTC hour of the settling event. Each UTC hour belongs to the local date of its first minute.
- Time to first token is `step/start` → first token; decode is first token → message, counted when the message reports output tokens.
- A `compaction/summary` with usage adds one request to the compaction row of its provider and model.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Usage dashboard guide](../../../docs/user/guide/usage.md) — what the Settings section shows and how to read it.
- [Session projection subsystem](../../../docs/subsystems/session-projection.md) — the registry that drives units.
- [Projection cache package](../session-projection-cache/README.md) — the stored rows the zero-I/O read uses.

-----

<a id="model-experience"></a>
## Model Experience

None, as the usage service folds already-logged usage into a host-only read model for Settings and registers nothing model-facing.

#### KV Cache effect

None; the package never assembles or sends provider requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what the figures count.

- **Only logged usage counts** — model calls outside the agent loop and compaction, such as title generation, and failed compaction calls log no usage.
- **No reasoning figures from the shipped adapters** — neither shipped adapter reports reasoning tokens, so every row shows none.
- **:30 and :45 offsets shift up to 45 minutes** — usage in the second part of an hour that crosses local midnight counts toward the earlier day.
- **Ledger state grows with active hours** — a Session active 8 hours a day for a year holds about 3,000 rows per model.
- **A crash can leave a stored row one turn behind** — the row is replaced the next time the Session opens.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
