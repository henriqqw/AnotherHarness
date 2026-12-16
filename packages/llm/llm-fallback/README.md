---
description: "The fallback executor for users and maintainers who want a limited model request to continue on routes they listed themselves."
kind: "package-reference"
---

# @squidharness/squid-llm-fallback

English | [中文](README.zh.md)

## Summary

Mount `@squidharness/squid-llm-fallback` to continue a rate- or quota-limited model request on the first eligible route of an ordered chain the user configured. The switch happens inside the same turn and step, a later turn returns to the primary model once its cooldown ends, and every route change is a durable `llm/fallback` event written before the request it explains. The chain is empty by default, which disables the plugin.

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

Mount this plugin when a user holds working credentials for more than one provider or model and wants a limited request to continue on another of them instead of ending the turn. It only switches to routes the user listed, in the listed order, and only for the failure codes the user configured.

### When to choose it

Choose it for agent runs where a provider limit should not stop the conversation. Skip it when every request must stay on one route; `squid-llm-retry` alone then keeps recovering the same route. Direct `ctx.llm.stream()` callers and out-of-process subagents do not use the chain.

### Minimal configuration

```yaml
- id: llm-fallback
  name: '@squidharness/squid-llm-fallback'
  config:
    chain:
      - { provider: deepseek-official, model: deepseek-chat }
      - { provider: my-openai, model: gpt-5-mini, reasoningEffort: low }
```

| Field | Default | Meaning |
|---|---|---|
| `chain` | `[]` | Ordered `{ provider, model, reasoningEffort? }` routes; no two entries share a provider and model. |
| `combos` | `[]` | Named `{ id, name, entries }` route orders, selected as model `<id>` of the virtual `combo` route; `id` matches `^[a-z0-9][a-z0-9-]{0,63}$` and is unique, `name` is not blank, entries follow the `chain` rules, and a combo without entries is an unoffered draft. Neither `chain` nor a combo entry may name provider `combo`. |
| `codes` | `RATE_LIMIT`, `QUOTA`, `ACCOUNT_QUOTA` | Failure codes that start a fallback; non-empty and unique. |
| `defaultCooldownMs` | `300000` | Cooldown of a failed route when the provider names no delay; at most `maxCooldownMs`. |
| `maxCooldownMs` | `86400000` | Upper bound of every cooldown. |
| `returnToPrimary` | `true` | Whether a later turn returns to the primary once its cooldown ends. |
| `allowTextOnlyWithImages` | `false` | Whether a text-only route may continue a request that carries images. |

Every field is live: an edit applies at the next decision without a remount. The Host refuses a duplicate route, empty or repeated codes, and a non-positive duration before it persists the edit; a `defaultCooldownMs` above `maxCooldownMs` fails loading, and a live edit that crosses it is clamped to the maximum.

### What you can observe

A switch appends `llm/fallback` with `phase: switched`, the failed route, the new route, the stored primary, the failure, the failed route's cooldown end, and every chain entry passed over with its reason (`cooling`, `unroutable`, `context-window`, or `image-input`). The loop then logs the new route's `request/header` and `request/context`. A later turn's first step whose primary has cooled down writes `phase: restored` before its request. When no entry is eligible, one `phase: exhausted` event lists them and the turn ends with the original failure. The `llmFallback` projection exposes the active route, the primary, and when the primary is tried again.

While `combos` is non-empty, the plugin registers the virtual `combo` route (`LlmProviderInfo.virtual`), which lists one model per combo with entries; live edits replace the route set. A request of a combo Session goes to the first entry that is not cooling and that no skip reason excludes. A change of serving entry appends `llm/combo` with `phase: routed` before the request, a configured failure appends `phase: switched` and retries the same step on the next entry, and no eligible entry appends `phase: exhausted`: at request preparation the turn ends with `COMBO_EXHAUSTED`, after a failure with the original failure. A combo never consults `chain`, and `returnToPrimary` does not apply to it. The projection's `combo` view names the combo, its serving entry, and the earliest return time of a cooling entry passed over.

### Failures and recovery

The plugin asks the rest of the `agent/request-error` waterfall first and keeps any downstream `retry`. It does nothing for a route whose `retryPolicy.mode` is `always`, for a code outside `codes`, or with an empty chain. An explicit model selection ends the active fallback and keeps every cooldown. Cancellation or plugin disposal during a decision writes no event.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

The user's chain is the only source of routes, and the Session log is the only source of state. The plugin never writes `model/selection` or the default model; it stores the primary in its own event, so the model picker shows the serving route from `request/header` while the projection remembers what to return to.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The function plugin: Config, the switch decision, and the three listeners |
| [`src/combo-route.ts`](src/combo-route.ts) | The virtual `combo` route adapter and combo lookup |
| [`src/policy.ts`](src/policy.ts) | `fallbackCooldownUntil` and exact-route identity |
| [`src/projection.ts`](src/projection.ts) | The `llmFallback` fold and its client view |
| [`src/types.ts`](src/types.ts) | Browser-safe `llm/fallback` payload and view types |
| [`src/brand.ts`](src/brand.ts) | The `FallbackId` and `ComboId` brands |

### Listener placement

`agent/request-error` delegates first, then walks the chain. `agent/request` and `system-prompt/assemble` are Host-level prepended listeners, so they run outside the Agent-scoped model selection and see its result; they rewrite only a proposal that names the stored primary, the active route, or a route that already failed in the current step, so a route another plugin chose passes through. A restore is decided once, when the first step of a later turn assembles its prompt, and applied by that step's first request. One resolution function serves all three listeners for combos: a proposal that names `combo/<id>`, the combo's serving entry, or an entry that failed in this step is routed through the combo, and the assembled `provider` and `model` variables name the entry the same resolution picks.

### Cooldowns

`fallbackCooldownUntil(failure, policy, now)` returns `undefined` for an unconfigured code and otherwise `now` plus the provider delay, or `defaultCooldownMs` when the provider delay is not a positive finite number, clamped to `[0, maxCooldownMs]`. Clamping both sources keeps one bound for every cooldown, including a live default above the maximum. Cooldowns are per Session and keyed by provider and model.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Spec llm/0002](../../../specs/llm/0002-user-configured-model-fallback.md) — the acceptance criteria and design.
- [Spec llm/0003](../../../specs/llm/0003-named-model-combos.md) — named model combos.
- [User-configured model fallback](../../../.agents/notes/implemented/feature/2026-12-14-user-configured-model-fallback.md) — the decision record.
- [Bounded LLM request recovery](../../../.agents/notes/implemented/architecture/2026-06-21-bounded-llm-request-recovery.md) — the same-route recovery this package extends.
- [squid-llm-retry](../llm-retry/README.md) — the same-route retry executor that runs before a fallback.

-----

<a id="model-experience"></a>
## Model Experience

### Route changes

#### What the model sees

The `llm/fallback` event is not model-visible. The new route receives the same durable history; its own `request/header` and `request/context` record the change. From the next step, the system prompt's `provider` and `model` variables name the serving route; the switched attempt itself still carries the prompt rendered for the failed route.

#### Token effect

The switched request repeats the input tokens on the new route. An exhausted chain costs one failed request per later turn while the primary cools.

#### KV Cache effect

Prompt-cache reuse restarts after every route change, and assistant replay state owned by another adapter is dropped.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Cooldowns are per Session** — a new conversation pays one failed request on a limited primary.
- **Only the primary is restored** — an earlier chain entry whose cooldown ended is not re-promoted.
- **Capability checks are limited** — only context window and image input are compared; unknown capacity never skips an entry.
- **Cross-field limits are checked at load** — a live edit that sets `defaultCooldownMs` above `maxCooldownMs` is clamped rather than refused, because the vendored Schemastery has no cross-field validation hook.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is non-authoritative working context: notes for maintainers and open questions. Shipped behavior and accepted rationale live in the sections above, the package code, and the linked Agent Notes.

- The restore decision relies on prompt assembly running after `turn/start` and before `step/start`; the plugin tracks that position from `session/event` instead of reading the log.

</details>
