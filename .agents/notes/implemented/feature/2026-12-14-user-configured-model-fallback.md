# Agent Note: User-configured model fallback

Status: implemented

English | [中文](2026-12-14-user-configured-model-fallback.zh.md)

This note partially supersedes [Bounded recovery for transient LLM request failures](../architecture/2026-06-21-bounded-llm-request-recovery.md): it replaces that note's exclusion of automatic provider or model failover for routes the user lists. That note still owns failure facts, same-route recovery, and the exclusion of circuit breakers, shared provider health, and cross-agent retry budgets. [Spec llm/0002](../../../../specs/llm/0002-user-configured-model-fallback.md) owns the acceptance criteria.

## Problem

When the selected model answers with a rate or quota limit, the turn fails even when the user holds working credentials for another provider. `squid-llm-retry` recovers only the same route: normal mode gives up on a non-retryable code, an exhausted budget, or a provider delay above its cap, and `QUOTA` and `ACCOUNT_QUOTA` are not retryable by default. The bounded recovery note rejected failover because no consumer needed it; a user who lists the routes is that consumer.

## Decision

`@squidharness/squid-llm-fallback` is a base-bundle function plugin with an empty default chain, so it ships inert.

- **Only listed routes, only configured codes.** The user lists exact `{ provider, model, reasoningEffort? }` routes in order and the failure codes that start a fallback. The plugin never discovers, ranks, or chooses another route.
- **Same turn, same step.** On `agent/request-error` the plugin asks downstream listeners first, keeps a downstream `retry`, and defers entirely to an `always`-mode route. Otherwise it cools the failed route, walks the chain, skips entries that are cooling or already failed in this step, unroutable, smaller than the projected context, or text-only while the request sends image bytes, and returns `retry` on the first remaining entry.
- **Durable before the request.** Every switch, restore, and exhausted chain appends `llm/fallback` before the `request/header` of the attempt it explains. The event is required on read like `llm/retry`, because a release package cannot write the envelope's `ignorable` marker.
- **No user selection is written.** The plugin never appends `model/selection` and never saves the default model; it stores the primary in its own event. An explicit selection ends the episode and keeps cooldowns.
- **Restore only the primary, only at a turn's first step.** When a later turn's first step assembles its prompt and the primary's cooldown has ended, that step's first request returns to the primary after a `restored` event. Within a turn the route changes only by a switch.
- **Host-level prepended listeners.** `agent/request` and `system-prompt/assemble` run outside the Agent-scoped model selection; they rewrite only a proposal that names the stored primary, the active route, or a route that already failed in the current step, so a route another plugin chose passes through.
- **Cooldowns are clamped.** `fallbackCooldownUntil` uses the provider delay when it is a positive finite number and `defaultCooldownMs` otherwise, both clamped to `maxCooldownMs`, so every cooldown has one upper bound even after a live edit.

## Alternatives considered

- **Switch through `model/selection`** — rejected: it would save the fallback as the default model, look like a user choice, and leave no durable primary to restore.
- **Fail over inside llm-retry** — rejected: llm-retry owns same-route policy, and mixing route changes into it would change the meaning of its `always` mode and its per-route budgets.
- **A route seam inside `installModelSelection`** — kept as the alternative if listener order cannot hold; headless and subagent Sessions install no selection, so it cannot be the only mechanism.
- **An ignorable plugin record** — rejected: only experimental packages may write one, and a format migration keeps such records only on a best-effort basis.
- **Re-promote the entry whose cooldown ends first after an exhausted chain** — rejected: only a restore changes the route without a failure, and a restore returns only to the primary.

## Consequences

- A switch sends the conversation to another provider the user listed, with that provider's own credential; [privacy](../../../../docs/privacy.md) documents the case.
- Prompt-cache reuse restarts after each route change, and assistant replay state owned by another adapter is dropped.
- The switched attempt still carries the system prompt rendered for the failed route; the next step names the serving route.
- Cooldowns are per Session, so each new conversation pays one failed request on a limited primary.
- The vendored Schemastery has no cross-field validation, so `defaultCooldownMs` above `maxCooldownMs` fails at load and a live edit that crosses it is clamped rather than refused.

## Testing

`packages/llm/llm-fallback/tests` names each acceptance criterion of spec llm/0002 in its test titles and covers the switch, skip reasons, exhausted chain, restore, explicit selection, llm-retry composition, Config validation, subagent and fork isolation, JSONL persistence with the plugin unmounted, and Loader composition with model selection.
