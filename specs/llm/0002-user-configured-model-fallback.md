# 0002 — User-configured model fallback

| Field | Value |
| --- | --- |
| Status | approved |
| Area | llm (llm-fallback; client ui-chat, ui-llm-limits) |
| Owner | henriqqw |
| Created | 2026-12-14 |
| Related | [Bounded LLM request recovery](../../.agents/notes/implemented/architecture/2026-06-21-bounded-llm-request-recovery.md) (partially superseded here), [spec privacy/0002](../privacy/0002-user-data-privacy-by-default.md), `specs/llm/0001-honest-rate-limit-awareness.md` (F1, drafted in parallel) |

## Problem

When the selected model answers with a rate or quota limit, the turn fails. `ah-llm-retry` recovers only the same provider/model route: in normal mode it delegates a non-retryable code, an exhausted budget, or a provider `Retry-After` above its 10-second cap (`packages/llm/llm-retry/src/index.ts:215-231`), and `QUOTA` and `ACCOUNT_QUOTA` are not default retryable codes (`packages/llm/llm/src/retry-policy.ts:18-24`). The user must read the error row, pick another model, and resend, even when they hold working credentials for another provider.

The bounded recovery note leaves automatic provider or model failover out of scope because every request names one explicit route and no consumer needed failover (its lines 21, 91, and 101). This spec is that consumer: the user lists the exact routes, in order, and the harness switches to them only for the failure codes the user configured.

## Goals

- Continue a limited request on the first eligible route of a user-configured chain, inside the same turn and step.
- Show every switch, restore, and exhausted chain in the chat with its reason, and show an active fallback beside the composer.
- Return to the primary route on the first turn after its cooldown ends.
- Explain every route change with a durable event logged before the request that uses the new route.
- Apply the same chain to in-process subagent sessions, each with its own state.

## Non-goals

- Circuit breakers, shared provider health, or cross-agent retry budgets; the bounded recovery note keeps these out of scope (its line 94), so cooldowns are per session.
- Choosing, discovering, or ranking routes the user did not list, and capability checks beyond context window and image input.
- Re-promoting an earlier chain entry whose cooldown ended; only the primary is restored.
- Changing the route inside a turn except by a switch; a restore happens only at a turn's first step.
- Fallback for direct `ctx.llm.stream()` callers (compaction summaries, vision-bridge descriptions) and for out-of-process subagents (ACP, Codex, Claude Code, Harness SDK children), which follow their own runtime's configuration.
- Resuming a turn after the chain is exhausted; F1's planned `llm-limit-resume` owns that.

## User-visible behavior

- **Configure.** While llm-fallback is served, Settings → Models shows a "Model fallback" section below the providers. The user builds an ordered list of `{provider, model}` entries from the models their configured providers list, each with an optional reasoning effort, and chooses whether to return to the primary model and whether a text-only model may continue a conversation that contains images. `codes` and the cooldown durations sit in a collapsed advanced section. Entries whose provider is not configured, whose model the provider does not list, or whose effort the model does not offer show a warning and stay saved. The list is empty by default, which disables fallback.
- **Switch.** When the current model fails with a configured code that same-route recovery leaves unresolved, the same step continues on the first eligible entry. The chat shows a row at that point, for example "Switched from P to F: P hit its rate limit and will be tried again after 14:05"; its collapsed details show the failure and each entry passed over with its reason.
- **While active.** A chip below the composer names the active model and when the primary is tried again, and the model picker shows the active model. Choosing any model in the picker, the primary included, ends the fallback; the chosen model serves from the next step even while it is cooling, and a later switch still skips entries that are cooling.
- **Restore.** On the first step of a later turn, once the primary's cooldown has ended, the request returns to the primary and the chat shows "Returned to P". While the primary is cooling, or when return-to-primary is off, the turn stays on the fallback.
- **Exhausted.** When no entry is eligible, the row says that no fallback was available and lists each entry's reason; the turn then ends with the original error row, as today. The next turn starts again on the model that failed, unless it restores the primary.
- **Subagents.** In-process subagents use the same chain, with their own rows and cooldowns. A child starts on the parent's latest logged route (`packages/subagent/subagent/src/child-agent.ts:59-84`), so a child created during an active fallback starts on the fallback; a fork child also inherits the parent's fallback state through its seeded log and can return to the parent's primary.
- **Headless and SDK.** The routing is identical; `llm/fallback` events appear in the Session log and SDK event projections.

## Acceptance criteria

- **AC-1** — Given chain `[F]` and a primary P whose request fails with an eligible code that every other `agent/request-error` listener leaves terminal, when the failure is offered for recovery, then the same turn and step retry on F, the log holds `llm/fallback` (`phase: switched`, `from: P`, `to: F`, `primary: P`) before the retry's `request/header` (`reason: change`) and `request/context`, and the step completes on F.
- **AC-2** — Given a switch, when the Web client renders the Session live or rebuilds it from history, then a `model-fallback` row at the failed step names P, F, the failure code, and the cooldown end, and while the fallback is active a composer chip names F and when P is tried again.
- **AC-3** — Given chain entries that are cooling (including a route that already failed in this step), unroutable, below the projected context size, or text-only while the request carries images, when a switch is decided, then each is skipped and listed in `skipped` with reason `cooling`, `unroutable`, `context-window`, or `image-input`; when no entry remains, one `llm/fallback` with `phase: exhausted` lists them, no retry happens, and `turn/end` records the original failure.
- **AC-4** — Given an active fallback whose primary cooldown has ended and `returnToPrimary: true`, when the next turn's first step runs, then its request goes to P, `llm/fallback` with `phase: restored` precedes that request's `request/header`, and that step's system prompt names P in its `provider` and `model` variables.
- **AC-5** — Given an active fallback whose primary is still cooling, including right after an `exhausted` event on the active route, or `returnToPrimary: false`, when later turns run, then each turn's first request goes to the active route and no `restored` event is written.
- **AC-6** — Given an active fallback, when the user selects a model explicitly (`model/selection`), then the projection clears the active fallback and its stored primary and keeps every cooldown, the selected model serves the next step even while it is cooling, and llm-fallback has written neither `model/selection` nor the default model setting at any point.
- **AC-7** — Given a route whose `retryPolicy.mode` is `always`, when its request fails with an eligible code, then llm-fallback returns the downstream result without acting, llm-retry keeps retrying the same route, and no `llm/fallback` event is written.
- **AC-8** — Given a failure whose code is not in `codes` (for example `AUTH` or `CONTEXT_WINDOW_EXCEEDED` under the defaults), when it reaches llm-fallback, then the downstream result is returned unchanged and no event is written.
- **AC-9** — Given an invalid Config (duplicate route, empty provider or model, empty `codes`, a non-positive duration, or `defaultCooldownMs` above `maxCooldownMs`), when the plugin loads, then loading fails with a message naming the field; given a valid live edit, then the next decision uses it without remounting the plugin; an invalid single-field live edit is refused before persistence, and a live `defaultCooldownMs` above `maxCooldownMs` is clamped to `maxCooldownMs`.
- **AC-10** — Given a parent Session and an in-process subagent Session that both use P, when the subagent's request to P fails with an eligible code, then the subagent switches with its own `llm/fallback` events and cooldowns, and the parent's next request still goes to P.
- **AC-11** — Given llm-fallback is served, when the user adds, removes, reorders, or edits chain entries on the Models page, then the change persists through the `llm-fallback` config form, and entries with an unregistered provider, a model the provider does not list, or an effort the model does not offer are flagged; given it is not served, the chain editor is absent.
- **AC-12** — Given a log containing `llm/fallback` events, when it is reopened with llm-fallback unmounted, then it loads, the events survive a JSONL round trip unchanged, message derivation ignores them, and the next request uses the last logged route.
- **AC-13** — Given a chain entry whose `reasoningEffort` its model does not offer, or a primary effort inherited by the switched request, when the request moves to that entry, then neither effort is sent, the model's default applies, and the request does not fail with `UNSUPPORTED_REASONING_EFFORT`.

## Contracts

### Package

`packages/llm/llm-fallback` publishes `@anotherharness/ah-llm-fallback`, a function plugin (`name = 'llm-fallback'`) that adds no service and injects `agents`, `sessionProjections`, and `llm`. Its browser-safe `./types` subpath holds the `SessionEventMap` augmentation and payload types, as `packages/llm/llm-retry/src/types.ts` does, so client packages type the event without the Host plugin.

### Configuration

Every field is `.volatile()`. The vendored Schemastery has no `.check()` and refuses a volatile field inside a `transform`, so single-field rules (duplicate routes, repeated codes) run as a `transform` inside each volatile field, which the Host applies at load and before every settings write (`docs/subsystems/settings.md:13`). The one cross-field rule, `defaultCooldownMs` at most `maxCooldownMs`, fails loading; a live edit that breaks it cannot be refused and is clamped by `fallbackCooldownUntil`. Each decision captures one snapshot.

| Field | Type | Default | Validation |
| --- | --- | --- | --- |
| `chain` | `{ provider: string; model: string; reasoningEffort?: string }[]` | `[]` | non-empty strings; no two entries share `provider` and `model` |
| `codes` | `string[]` | `['RATE_LIMIT', 'QUOTA', 'ACCOUNT_QUOTA']` | at least one; non-empty and unique |
| `defaultCooldownMs` | integer | `300000` (5 min) | positive safe integer, at most `maxCooldownMs` |
| `maxCooldownMs` | integer | `86400000` (24 h) | positive safe integer |
| `returnToPrimary` | boolean | `true` | — |
| `allowTextOnlyWithImages` | boolean | `false` | — |

With an empty `chain`, every listener passes its input through unchanged, so the base row is inert.

### Event `llm/fallback`

```ts ignore-check
type FallbackId = Branded<'FallbackId'>
interface FallbackRoute { provider: string; model: string; reasoningEffort?: ReasoningEffortId }
type FallbackSkipReason = 'cooling' | 'unroutable' | 'context-window' | 'image-input'

interface LlmFallbackEventData {
  fallbackId: FallbackId
  phase: 'switched' | 'restored' | 'exhausted'
  turn: number
  step: number
  from: FallbackRoute
  to?: FallbackRoute
  primary: FallbackRoute
  failure?: LlmFailure
  cooldownUntil?: number
  skipped: { route: FallbackRoute; reason: FallbackSkipReason }[]
}
```

- Non-surface and log-only, like `llm/retry`; message derivation ignores it. It is appended before the `request/header` of the attempt it explains.
- `switched`: `from` is the failed route and `to` the route of the retried attempt with the effort actually requested; `failure` and `cooldownUntil` (epoch milliseconds) describe `from`.
- `exhausted`: the same fields without `to`, written once before the original failure stands.
- `restored`: `from` is the fallback being left and `to` equals `primary`; it has no `failure` or `cooldownUntil`.
- `fallbackId` is minted by the `switched` event that leaves the primary and repeated by later events until that episode's `restored` event or an explicit selection; an `exhausted` event outside an episode mints its own.
- `skipped` lists, in chain order, every entry passed over before `to`, or every entry for `exhausted`.

### Projection `llmFallback`

Versioned state `{ primary?: FallbackRoute; active?: { route: FallbackRoute; fallbackId: FallbackId; turn: number }; cooldowns: Record<string, number> }`, with cooldowns keyed by exact route. It folds `switched` (sets `primary`, `active`, and the cooldown of `from` from the event), `exhausted` (the cooldown of `from`), `restored` (clears `primary` and `active`), and `model/selection` (clears `primary` and `active`, keeps cooldowns). The composer chip reads its wire view `{ active?, primary?, primaryCooldownUntil? }`.

### Policy function

`fallbackCooldownUntil(failure, policy, now)` in `packages/llm/llm-fallback/src/policy.ts` is pure. It returns `undefined` when `failure.code` is not in `policy.codes`; otherwise it returns `now + clamp(failure.providerRetryAfterMs ?? policy.defaultCooldownMs, 0, policy.maxCooldownMs)`, where a `providerRetryAfterMs` that is not a positive finite number counts as absent, matching llm-retry's guard (`packages/llm/llm-retry/src/index.ts:227-229`).

### Listener obligations

- **`agent/request-error`** (Host level): awaits `next()` first and returns a downstream `retry` unchanged. It returns the downstream result without acting when `retryPolicy?.mode === 'always'`, when the chain is empty, or when `fallbackCooldownUntil` returns `undefined`. Otherwise it reads the failed route from `agent.session.requestHeader()`, because the payload carries `provider` but no model (`packages/core/agent/src/runtime-types.ts:338-353`), decides as described under Design, appends `llm/fallback`, and returns `{ kind: 'retry' }` after `switched` or the downstream result after `exhausted`.
- **`agent/request`** (Host level, `prepend: true`): awaits `next()`. When the projection has an active fallback and the proposed route equals the stored primary, the active route, or a route that already failed in the current step (the loop proposes the last logged header, which after a second switch in one step names the previous fallback), it returns the active route, or, on a restoring step, the primary with its recorded effort after appending `restored`; on the active route the entry's offered effort replaces any inherited effort. Any other proposal passes through, so a route chosen by another plugin is never rewritten.
- **`system-prompt/assemble`** (Host level, `prepend: true`): for a turn assembly of an agent with an active fallback, it rewrites the `provider` and `model` variables to the route that will serve the step: the primary on a restoring step, the active route otherwise.
- **Disposal:** unregisters the listeners, then aborts and awaits in-flight decisions; a callback captured before disposal cannot return `retry`, the obligation llm-retry already meets (`packages/llm/llm-retry/src/index.ts:243-258`).

### Session-log impact

- New `SessionEventMap` member `llm/fallback`; `SESSION_FORMAT_VERSION` does not change and no migration is needed, because the type first appears at the current version.
- The event is required on read, like `llm/retry`. A release package cannot write the envelope's `ignorable` marker: `Session.append` has no envelope option (`packages/core/session/src/index.ts:798-827`), and the only writer of the marker, `appendPluginRecord`, is limited to `packages/experimental/` ([ignorable events decision](../../.agents/notes/implemented/architecture/2026-08-30-retain-ignorable-external-session-events.md)).
- Current builds read the event with llm-fallback unmounted, because `KNOWN_SESSION_EVENT_TYPES` is generated from every repository declaration (`packages/core/session/src/known-event-types.ts:8-22`). Older builds refuse such a log before execution, which the [reader compatibility rule](../../.agents/notes/implemented/process/2026-10-08-session-reader-compatibility-review.md) accepts. Adding an ordinary event type is an established `same-version` change ([compatibility rules](../../docs/persistence-changes/README.md#compatibility-rules), line 55), so the persistence record needs no explicit `--decision` flag; its Compatibility section still states how older and newer readers behave ([review procedure](../../docs/cookbook/reviewing-persistence-type-changes.md)).
- No model-visible input is added: `request/header` and `request/context` already log a route change (`packages/core/agent-loop/src/agent.ts:643-683`), and a changed persona is logged as `system/message`.

### Client contributions

- **ui-chat:** a `model-fallback` conversation node that matches `llm/fallback`, modeled on the retry node (`packages/client/ui-chat/src/client/conversation-nodes/retry.ts:41-97`). Events of one episode within one step render as one row updated to the latest event; the same fold runs for live events and history rebuild. Copy is locale-owned in English and Chinese.
- **ui-llm-limits** (new `packages/client/ui-llm-limits`): the chip is a `conversation.composer.dock` entry (`packages/client/ui-conversation/src/client/contract/slots.ts:198-199`), beside ui-chat's stat pills (`packages/client/ui-chat/src/client/apply.ts:331-340`), and reads the `llmFallback` wire view. The chain editor registers into `settings.models.footer` (`packages/client/ui-settings-models/src/client/slot-contract.ts:36-40`) through `ctx.configForms.whileServed(['llm-fallback'], …)`, the pattern at `packages/client/ui-settings-agent-loop/src/client/index.ts:47-48`.
- **Shared with F1.** `specs/llm/0001-honest-rate-limit-awareness.md` adds a resume-mode section to the same Models-page card and a `conversation.chat.turn-error-actions` entry from this package; whichever change lands first creates the package. The shared card registers while either Host namespace is served and shows each section only for a served namespace, because `whileServed` passes the served set to its registration (`packages/client/ui-settings/src/client/config-form.ts:304-317`).
- The approved plan placed the chip in the `conversation.composer` chain (`packages/client/ui-conversation/src/client/apply.ts:315`). That chain holds selector-routed replacements of the composer (`contract/slots.ts:186-187`), which ui-approval uses to replace the composer with its panel (`packages/client/ui-approval/src/client/index.ts:91-103`), so an always-visible chip belongs in the dock.

## Design

### Listener placement and order

- **`agent/request`.** Cordis keeps one listener list per event, filters scope at dispatch, unshifts a prepended listener, and runs the first listener outermost (`vendor/cordis/src/events.ts:165-175`, `:234-259`). `installModelSelection` registers its agent-scoped `agent/request` listener without prepend (`packages/core/agent/src/model-selection.ts:96-112`), so a Host-level prepended listener always runs outside it and sees its result. No other shipped `agent/request` listener is prepended. The payload carries `turn` and `step` (`runtime-types.ts:337`), and the loop re-runs the waterfall for every attempt (`packages/core/agent-loop/src/agent.ts:409-410`, `:511-526`).
- **`system-prompt/assemble`.** session-reference also prepends, to record the route each assembly names (`packages/context/session-reference/src/index.ts:126-134`). A later prepend runs outside an earlier one, so session-reference must activate after llm-fallback to observe the rewritten variables. Row order does not set activation order (`packages/bundle/base/cordis.patch.yml:12-13`), and session-reference is a web-app row (`packages/bundle/web-app/cordis.patch.yml:80-81`) while llm-fallback is a base row, so a loader composition test of the shipped web-app profile pins the order.
- **`agent/request-error`.** Because llm-fallback delegates first and defers in `always` mode, its position relative to llm-retry (`packages/bundle/base/cordis.patch.yml:88-89`) does not change the outcome. In `always` mode llm-retry consults downstream listeners before its own unbounded retry (`packages/llm/llm-retry/src/index.ts:199-214`), and a deferring llm-fallback leaves that retry in place. In normal mode llm-retry delegates exactly the failures it gives up (`:215-231`), so `QUOTA` falls back at once while a `RATE_LIMIT` with a short `Retry-After` is first retried on the same route.

### Switch decision

1. Capture the Config snapshot and `now`; take the failed route from the last request header, counting its effort only when the adapter did not default it (`adapterDefaults.reasoningEffort`). When the failed route is the stored primary or the active route, the episode continues with the stored primary; any other failed route, for example one chosen by another plugin, starts a new episode with itself as primary.
2. Compute `cooldownUntil` with `fallbackCooldownUntil`; `undefined` delegates.
3. Walk the chain in order and skip an entry as `cooling` when its cooldown ends after `now` or it already failed in this step; as `unroutable` when `ctx.llm.resolveModelInfo` rejects, for example with `NO_ADAPTER` (`packages/llm/llm/src/index.ts:993-997`); as `context-window` when its `context.contextWindow` (`packages/llm/llm/src/types.ts:343-347`, `:410-421`) is below the `contextPressure.projectedTokens` reading (`packages/llm/token-meter/src/projection.ts:30-47`); and as `image-input` when the request surface sends an image as image bytes, the entry's `inputModalities` is known and lacks `image` (`types.ts:330-341`), and `allowTextOnlyWithImages` is false. Unknown capacity or modalities never skip an entry.
4. Append `switched` and retry on the first remaining entry, or append `exhausted` and return the downstream result.

Each switch cools the failed route, and the same-step rule excludes it for the rest of the step even when its cooldown ends first, so one step makes at most `chain.length` switches. llm-retry's budget still applies to each route, because its state resets at every `step/start` (`packages/llm/llm-retry/src/index.ts:125-138`).

### Restore

The restore decision is made once, when the first step of a turn later than `active.turn` is assembled, and holds when `returnToPrimary` is true and the primary's cooldown end is not later than `now`. That step's first request then goes to the primary after `restored`; a cooldown that ends after the assembly takes effect at the next turn's first step. Within a turn the route changes only by a switch, and if the restored primary fails again in that step, a new switch follows.

An `exhausted` event leaves the episode active: while the primary still cools, the next turn's first request goes to the active route again, and the chain is walked again only if that request fails, so an exhausted chain costs one failed request per turn. Starting that turn on the entry whose cooldown ends first was not chosen, because only a restore changes the route without a failure, and a restore returns only to the primary.

### Log, model picker, and persona

- No agent-loop change: a changed route already produces `request/header` with `reason: 'change'` and `request/context` (`packages/core/agent-loop/src/agent.ts:643-683`).
- llm-fallback never appends `model/selection` and never calls `selectModel`, which records the selection and saves the default model (`packages/api/session-controller/src/commands.ts:157-189`). It stores the primary in `llm/fallback.primary`, because without a pending pick the Session-local selection reads the last logged header (`packages/api/session-controller/src/agent.ts:287-357`, getter at `:299-314`), and after a switch that header names the fallback.
- The model picker shows the active fallback because `lastUsed` folds from `request/header` (`packages/api/session-controller/src/model-selection-projection.ts:35-68`); the chip explains why.
- An explicit selection ends the episode: the projection drops `primary` and `active`, so the `agent/request` listener passes the selected route through even while it is cooling. The cooldowns stay, so a later switch still skips routes known to be limited; the approved plan said only that a selection resets the fallback.
- The persona's `provider` and `model` variables come from `agent.options` (`packages/core/agent-loop/src/index.ts:389-390`) or, in API Sessions, from the Session-local selection (`model-selection.ts:82-95`). The assemble listener makes both name the serving route.

### Accepted trade-offs

- The switched attempt's system prompt still names the primary, because the loop renders it once per step before the attempt loop (`packages/core/agent-loop/src/agent.ts:407`); the log records that prompt, and the next step renders the fallback's name.
- The `[model changed: …]` notice of `installModelSelection` (`model-selection.ts:47-61`, `:113-126`) fires on neither a switch nor a restore: the assembled selection follows the last logged header, so it equals the previous route at each pre-step, and headless Sessions install no selection. The persona variables are the model's only signal of the new route.
- Requests to the new route drop assistant replay state owned by another adapter (`packages/llm/llm/src/index.ts:999-1014`), and prompt-cache reuse restarts after each route change.
- A text-only route admitted by `allowTextOnlyWithImages` receives placeholder text for each image (`packages/llm/llm/src/index.ts:1078-1082`).

### Privacy

A switch sends the conversation to a route the user listed, with that provider's own configured credential; the chain is empty by default and the chat row shows every switch. Compatibility lookups run only inside a switch decision during the user's turn. The implementation adds this case to the Model requests item under "What leaves the machine" in [docs/privacy.md](../../docs/privacy.md) and its Chinese counterpart.

### Supersession and Agent Notes

This spec supersedes only the bounded recovery note's exclusion of automatic provider or model failover: its Problem statement (line 21), Out of scope item (line 91), and rejected alternative (line 101). Its exclusion of circuit breakers, shared provider health, and cross-agent retry budgets (line 94) stays in force. P4 adds `.agents/notes/implemented/feature/2026-12-14-user-configured-model-fallback.md` (a new user-facing capability, so the `feature` class) with its `.zh.md` and `.i18n.yaml` siblings, links it from the old note's opening paragraph, and annotates the three superseded statements in place, as that note already does for the per-provider policy (its line 103); partial supersession keeps both notes cross-linked ([Agent Note rules](../../.agents/notes/README.md#when-to-write-one)). This spec changes neither note.

### Alternatives considered

- **Switch through `model/selection`.** Rejected: it would save the fallback as the default model, look like a user choice, and leave no durable primary to restore.
- **Fail over inside llm-retry.** Rejected: llm-retry owns same-route policy, and mixing route changes into it would change the meaning of its `always` mode and its per-route budgets.
- **A route seam inside `installModelSelection`.** Kept as the alternative design if the order test cannot hold; not the first design, because headless and subagent Sessions install no selection.
- **An ignorable plugin record**, which the approved plan proposed for every new event. Rejected: only experimental packages may write one, and a format migration keeps records on a best-effort basis.

## Risks and mitigations

- **Listener order drift**, including a hot reload of llm-fallback that re-registers its prepend outside session-reference → the composition test fails on a changed load order; the route seam above is the alternative design.
- **The conversation reaches another provider** → only listed routes, an empty default chain, a visible row per switch, and the privacy documentation above.
- **Repeated failed requests** → a `QUOTA` that reflects an unpaid balance does not reset, so each restore after `defaultCooldownMs` costs one failed primary request; while the primary and every chain entry cool after an `exhausted` event, each turn costs one failed request on the active route ([Restore](#restore)); and each new conversation pays one failed request on a limited primary because cooldowns are per session, which subagents created during an active fallback avoid because they start on the parent's latest route. The user can raise `defaultCooldownMs`, turn off `returnToPrimary`, or pick a model.
- **Heuristic context check** → token-meter documents `projectedTokens` as a reference rather than a gating input (`packages/llm/token-meter/src/projection.ts:20-29`); a misestimate ends in `CONTEXT_WINDOW_EXCEEDED` on the fallback, which compaction recovery handles or which ends the turn as today.
- **Other call controls carry over** → an explicit `maxTokens` passes through unchanged; a fallback that rejects it fails with its own code, which llm-fallback does not handle under the defaults.
- **Older builds refuse new logs** → the same-version persistence record documents the refusal; the empty default chain writes no event.

## Rollout

The feature ships off: the base row has an empty chain. **P4** (Host) adds the package, the base row, the Agent Note triplet with the old note's cross-link, the privacy line, package and group READMEs, generated catalogs, the persistence record, both SDK expected outputs, and the session snapshots; it depends on the doc-drift PR (P1), because both edit the bounded recovery note. **P5** (client) adds the row, the chip, the chain editor, and the web-app client rows, and depends on P4. Nothing breaks for existing users, so no upgrade-guide entry is needed.

## Implementation plan

1. P4: scaffold `packages/llm/llm-fallback` (`src/index.ts`, `src/types.ts`, `src/brand.ts` for `FallbackId`, `src/policy.ts`) with the Config schema and `.check()` rules.
2. P4: add contract tests for `fallbackCooldownUntil` first; the user writes the function against them.
3. P4: declare `llm/fallback`, register the `llmFallback` projection, and install the three listeners with lifetime-tracked disposal.
4. P4: add the base row, the loader composition test, and the snapshot-harness support for `cooldownUntil` (the generic id normalizer already tokenizes `fallbackId`, `packages/test-support/session-snapshot/src/identity.ts:6`).
5. P4: record `model-fallback-switch` and `model-fallback-restore` under `snapshots/session/` with llm-replay's `providers` routes and an `overrideFile` that injects the failures (`packages/test-support/llm-replay/src/index.ts:113-153`); regenerate the TypeScript (`snapshots/sdk/`) and Python (`scripts/snapshots/python-sdk-single-exe/`) expected outputs.
6. P4: write the Agent Note triplet, the old note's cross-link, the privacy line, and the README updates; record the persistence change, an established `same-version` case.
7. P5: add the ui-chat node, the ui-llm-limits chip and editor with English and Chinese copy, the web-app client rows, and a `snapshots/web/` rendering that borrows `model-fallback-switch`.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/llm/llm-fallback/tests/switch.spec.ts`, `snapshots/session/model-fallback-switch` | ☑ unit; snapshot deferred |
| AC-2 | `packages/client/ui-chat/tests/model-fallback-node.client.spec.ts`, `packages/client/ui-llm-limits/tests/fallback-chip.client.spec.tsx`, `snapshots/web/model-fallback` | ◐ row; chip pending |
| AC-3 | `packages/llm/llm-fallback/tests/switch.spec.ts` (skip reasons, exhausted chain) | ☑ |
| AC-4 | `packages/llm/llm-fallback/tests/restore.spec.ts`, `snapshots/session/model-fallback-restore` | ☑ unit; snapshot deferred |
| AC-5 | `packages/llm/llm-fallback/tests/restore.spec.ts` (cooling primary, after `exhausted`, `returnToPrimary: false`) | ☑ |
| AC-6 | `packages/llm/llm-fallback/tests/model-selection.spec.ts` (session-controller composition, kept cooldowns, default-model spy) | ☑ |
| AC-7 | `packages/llm/llm-fallback/tests/retry-composition.spec.ts` (`always` mode) | ☑ |
| AC-8 | `packages/llm/llm-fallback/tests/policy.spec.ts`, `packages/llm/llm-fallback/tests/retry-composition.spec.ts` | ☑ |
| AC-9 | `packages/llm/llm-fallback/tests/config.spec.ts` | ☑ |
| AC-10 | `packages/llm/llm-fallback/tests/subagent.spec.ts` | ☑ |
| AC-11 | `packages/client/ui-llm-limits/tests/chain-editor.client.spec.tsx` | ☐ pending |
| AC-12 | `packages/llm/llm-fallback/tests/persistence.spec.ts` | ☑ |
| AC-13 | `packages/llm/llm-fallback/tests/switch.spec.ts` (effort handling) | ☑ |

The P4 change and the ui-chat row land first. The composer chip and the chain editor live in `packages/client/ui-llm-limits`, which the resume-at-reset change creates, so they follow once that package is on `main`. The session snapshots `model-fallback-switch` and `model-fallback-restore` and the `snapshots/web/model-fallback` rendering follow with them, because recording them needs a Linux or macOS run.

Each test name contains its criterion ID. Additional checks: the listener order test in `packages/llm/llm-fallback/tests/loader-composition.spec.ts` (model-selection and session-reference in the shipped web-app profile), the inert base row in `packages/bundle/base/tests/base.spec.ts`, `pnpm run test:snapshot -t model-fallback`, `pnpm run gen-persistence-catalog` with `pnpm --silent run verify-persistence-changes --json`, both SDK expected outputs, and the root `AGENTS.md` gates: `typecheck`, `lint`, `duplication`, `test:coverage`, `doc-sync`, `build`, `hygiene`, `gen-cordis-catalog`, `gen-config-catalog`, and for P5 `test:gui`, `test:web` in replay mode, `verify-client-ui-i18n`, and `gen-client-catalog`.
