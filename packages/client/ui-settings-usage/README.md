---
description: "The Usage section of the ah web client's Settings: local token totals, a daily heatmap, streaks, and per-model efficiency from the Host usage Remote."
kind: "package-reference"
---

# @anotherharness/ah-client-ui-settings-usage

English | [中文](README.zh.md)

## Summary

Open **Settings → Usage**, after Skills, to see the tokens every conversation on this machine used: today, this week, and a chosen period, an 84-day heatmap, the current and best streaks of active days, cache hit, output speed, and time to first token, and one row per provider and model. The Host computes everything from local Session logs; this package only renders it. The section exists while the Host serves the `usage` Remote namespace.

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

The page asks for a fresh summary each time it opens, in the browser's time zone. The period control at the top right asks for 7 days, 30 days, 84 days (the default), or All; the period total, **Efficiency**, and **Models** follow it, and it writes no setting. **Today** and **This week** show total tokens and requests. The heatmap spans the page in 12 week columns of 84 local days, with month labels, a five-level legend, and a tooltip per cell that is also the cell's accessible name. **Efficiency** shows cache hit as cache read ÷ (input + cache read), output speed in tokens per second, and the average time to first token, each with its formula on hover or focus and "—" when nothing was measured. The **Models** table lists requests and input, output, reasoning, cache-read, cache-write, and total tokens per provider and model, with compaction as its own row; each routed row leads with its provider's glyph (`ProviderGlyph`: the bundled mark of a known provider, otherwise a colored monogram), and while `llm.listProviders` lists the provider, its name opens that provider's card on the Models page. While the Host indexes older conversations the section says how many remain and refreshes as each one lands. The [usage guide](../../../docs/user/guide/usage.md) explains how tokens are counted.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Host half is an empty `apply`, present only so the package holds a Loader row. The browser half injects `remote.usage`, so it activates only while the Host serves that namespace, and registers `UsageSection` into the `settings.section` slot at order 30 in the Data group, with the `activity` and `models` search rows. `UsageSection` lays the page out with the `SettingsPage`, `SettingsSection`, `SettingsCard`, and `EmptyState` primitives. `UsageController` fetches `usage.summary` with the browser's IANA time zone, `Date.now()`, and the chosen period, reads `llm.listProviders` beside it, keeps at most one request in flight and one queued, and refetches on the forwarded `usage/updated` and `llm/adapters-updated` events and on `connection/reset` only after the section first loaded, so nothing asks the Host to index before the user opens it. `usageEfficiency` derives the three ratios from the Host's counters. Token figures use the locale-free helpers of `ui-primitives` with the shared thousand and million words; the section's copy lives in its `settings.usage` dictionary.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [session-usage](../../session/session-usage/README.md) — the Host ledger and the `usage` Remote this section reads.
- [ui-settings](../ui-settings/README.md) — the Settings shell and its `settings.section` slot.
- [ui-primitives](../ui-primitives/README.md) — the token formatters and the Tooltip the section renders.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package is a browser-side settings surface that registers no model surface.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No cost, export, or filters** — the section shows tokens only; prices, exports, and workspace filters are out of scope for spec session/0002, and the period control offers fixed windows only.
- **No site icons** — a model row shows the bundled mark or monogram only; a site icon stored with "Use site icon" shows on the Models page, since `llm.listProviders` does not carry it.
- **Week columns do not align to weekdays** — the heatmap groups the 84 days ending today into consecutive sevens, so a column starts on today's weekday plus one.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
