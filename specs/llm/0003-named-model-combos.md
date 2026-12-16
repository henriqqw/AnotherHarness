# 0003 — Named model combos

| Field | Value |
| --- | --- |
| Status | approved |
| Area | llm (llm-fallback, llm; core agent; client ui-model-selection, ui-chat, ui-llm-limits) |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [spec llm/0002](0002-user-configured-model-fallback.md) (extended here), [spec llm/0001](0001-honest-rate-limit-awareness.md), [spec llm/0004](0004-provider-health-check.md), [spec client/0004](../client/0004-settings-redesign.md) (the combo editor), [spec privacy/0002](../privacy/0002-user-data-privacy-by-default.md) |

The user approved this design in conversation on 2026-12-15. Details still open are listed under [Open questions](#open-questions).

## Problem

The composer model picker selects one provider/model route. [Spec llm/0002](0002-user-configured-model-fallback.md) adds one global fallback chain that follows every model. A user who wants one order of models for long coding work and another for quick questions must edit that single chain before each switch, and the picker never shows which order is in force. A user who thinks of "my coding setup" (a strong model, then a cheaper one from another provider, then a local one) has nothing to pick.

## Goals

- Let the user name ordered lists of routes ("combos") and pick a combo in the composer model picker like a model.
- Serve each request of a combo Session from its first eligible entry, and move to the next entry on a configured failure code. Reuse llm/0002's skip reasons, cooldowns, policy fields, and projection.
- Log every routing decision before the request it explains, and show the serving entry beside the composer.
- Leave the global chain unchanged for ordinary models.

## Non-goals

- Nested combos, and global-chain entries that name a combo.
- Load balancing, round-robin, or cost- and latency-based ordering; entries are tried strictly in order.
- Routing on health: [spec llm/0004](0004-provider-health-check.md) results appear in the editor, and routing never reads them.
- A reasoning-effort control for the combo itself; each entry carries its own effort.
- Carrying a combo into a non-fork in-process subagent; such a child starts on the parent's serving entry as an ordinary route ([Open questions](#open-questions)).
- Combos for out-of-process subagents (ACP, Codex, Claude Code, Harness SDK children).
- The combo editor; [spec client/0004](../client/0004-settings-redesign.md) owns it on the Models page.

## User-visible behavior

- **Define.** Settings → Models opens with a Combos section (client/0004). A combo has a display name, an id derived from the name (an editable lowercase slug), and an ordered list of entries. The user picks the entries from the models the configured providers list, each with an optional reasoning effort. A combo without entries is a saved draft that the picker does not offer.
- **Pick.** The composer model picker shows a "Combos" group above the providers. It has one item per non-empty combo, with the entries' model names in order as a summary. Picking one records it like any model pick and saves it as the default model.
- **Serve.** Each request goes to the first entry that is not cooling, is routable, fits the projected context, and accepts the request's images. A chip below the composer names the combo and the serving entry. While an earlier entry cools, the chip also says when that entry is tried again.
- **Advance.** When the serving entry fails with a configured code that same-route recovery leaves unresolved, the same step continues on the next eligible entry. The chat shows a row such as "Switched from A to B in combo Work: A hit its rate limit and will be tried again after 14:05".
- **Return.** When an earlier entry's cooldown ends, the next request goes back to it and the chat shows "Combo Work returned to A". Combos always prefer their own order, so `returnToPrimary` does not apply to them.
- **Nothing available.** Suppose no entry is eligible when a request is prepared. The turn ends with "No model in combo Work is available" and each entry's reason, and nothing is sent. When a failure leaves no eligible entry, the original error stands, as in llm/0002, and llm/0001's resume action still applies to it.
- **Global chain.** Ordinary models keep the global chain. A combo's entries are its whole chain, so the global chain never extends a combo.
- **Headless and SDK.** A default model `combo/<id>` routes the same way, and `llm/combo` events appear in the Session log and SDK event projections.

## Acceptance criteria

- **AC-1** — Given a Config with combo `work` (entries A, B) and an empty combo `draft`, when llm-fallback loads, then `ctx.llm.listProviders()` includes the route `combo` marked `virtual`, `ctx.llm.listModels('combo')` returns `work` with its display name and entries summary and omits `draft`, and the browser model catalog has a `combo` group. Given `combos: []`, no `combo` route is registered.
- **AC-2** — Given llm-fallback is loaded, when a live edit adds, renames, reorders, empties, or removes a combo, then `llm/adapters-updated` is emitted and the next `listModels('combo')` reflects the edit without remounting the plugin. Removing the last combo unregisters the route.
- **AC-3** — Given a `combos` value that breaks a rule, when the plugin loads, then loading fails with a message naming the combo and field. The rules are: an id that is malformed or duplicate, an empty name, two entries with the same provider and model in one combo, and an entry whose provider is `combo`. A `chain` entry whose provider is `combo` also fails. The same value as a live edit is refused before persistence. A combo without entries is accepted.
- **AC-4** — Given an empty combo, an id that no combo declares, or a combo selection that carries a reasoning effort, when `session.selectModel` is called with it, then it is refused with `session/model-unavailable` and no `model/selection` is written.
- **AC-5** — Given a Session whose selection is `combo/work` and A eligible, when a step's request is prepared, then it goes to A with A's offered effort. One `llm/combo` (`phase: routed`, `to: A`, no `from`) precedes its `request/header`. Later requests that A serves write no further `llm/combo`.
- **AC-6** — Given A ineligible for one reason, when a request of `combo/work` is prepared, then it goes to B, and the `routed` event lists A in `skipped` as `cooling` when A is cooling, `unroutable` when it cannot route, `context-window` when it is below the projected context size, or `image-input` when it is text-only, the request carries image bytes, and `allowTextOnlyWithImages` is false.
- **AC-7** — Given A serving and failing with a code in `codes` that every other `agent/request-error` listener leaves terminal, when the failure is offered for recovery, then the same turn and step retry on B, `llm/combo` (`phase: switched`, `from: A`, `to: B`, `failure`, `cooldownUntil`) precedes the retry's `request/header`, and A's cooldown is stored in the shared `llmFallback` cooldowns.
- **AC-8** — Given B serving because A cooled, when a request is prepared after A's cooldown ends, then it goes to A after a `routed` event with `from: B` and `to: A`. Within the step in which A failed, A is never chosen again.
- **AC-9** — Given every entry ineligible when a request is prepared, when the step starts, then one `llm/combo` (`phase: exhausted`, no `failure`) lists every entry in `skipped`, no `request/header` is written, and `turn/end` records an error with code `COMBO_EXHAUSTED`. Given the serving entry fails with an eligible code and no other entry is eligible, then `exhausted` carries the failure, no retry happens, and `turn/end` records the original failure.
- **AC-10** — Given a non-empty global `chain` and a combo Session whose serving entry fails with an eligible code, when the failure is offered for recovery, then no `llm/fallback` event is written and no chain route is tried. Given the user then picks an ordinary model in that Session, the global chain applies to it as in llm/0002.
- **AC-11** — Given a combo Session, when a step's system prompt is assembled, then its `provider` and `model` variables name the entry the request is routed to at assembly time. No `[model changed: …]` notice is added while the selection names the combo, including across entry changes.
- **AC-12** — Given a combo Session without a pending pick, when later turns run, then every request is still resolved through `work` as in AC-5 to AC-9. Such a Session either started from the default model `combo/work` or is a headless run with that default. For example, a cooling A sends the next request to B with a `routed` event.
- **AC-13** — Given combo `work`, when `ctx.llm.resolveModelInfo('combo', 'work')` is called, then it returns the context window, output cap, and input modalities of the first entry that resolves, with no reasoning metadata. When no entry resolves, it returns unknown capabilities and does not throw. Given a direct `ctx.llm.stream` call naming `combo/work`, it streams from that first resolvable entry and writes no event, and it fails with `COMBO_EMPTY` or `COMBO_EXHAUSTED` when there is no such entry.
- **AC-14** — Given the Web client with combos, when the picker opens, then a localized "Combos" group is listed first, with each combo's entries summary. Given a combo Session, the composer chip names the combo, its serving entry, and the earliest return time of a cooling earlier entry, and the chat shows a row for each `switched` and `exhausted` event and for each `routed` event that has a `from`, both live and after a history rebuild.
- **AC-15** — Given a log containing `llm/combo` events and a `model/selection` naming a combo, when it is reopened with llm-fallback unmounted, then it loads, the events survive a JSONL round trip unchanged, message derivation ignores them, and a new request fails with `NO_ADAPTER` and sends nothing until the user picks another model.
- **AC-16** — Given a combo Session serving A, when an in-process subagent is created, then a fork child continues routing through `work` with its own events and cooldowns. A non-fork child starts on A as an ordinary route, and the global chain applies to it.

## Contracts

### Packages

- `squid-llm-fallback` (`packages/llm/llm-fallback`) gains:
  - the `combos` field;
  - the `combo` route;
  - the event `llm/combo`;
  - the projection's `combo` state;
  - the listener changes below.

  Its browser-safe `./types` subpath gains `ComboId`, `LlmComboEventData`, and the wire view field.
- `squid-llm` (`packages/llm/llm`) gains:
  - `LlmProviderInfo.virtual?: true`, which `prepareRoutes` copies (`packages/llm/llm/src/index.ts:441-443`) and `listProviders()` returns;
  - the error codes `COMBO_EMPTY` and `COMBO_EXHAUSTED`, exported with the other code constants.
- `squid-agent` (`packages/core/agent`) gains the notice rule under [Model-selection notice](#model-selection-notice).

### Configuration

`combos` is a new volatile field. A `transform` inside the field validates it, as for `chain` (llm/0002 Contracts).

| Field | Type | Default | Validation |
| --- | --- | --- | --- |
| `combos` | `{ id: string; name: string; entries: { provider: string; model: string; reasoningEffort?: string }[] }[]` | `[]` | See the rules below. |

The `combos` rules:
- `id` matches `^[a-z0-9][a-z0-9-]{0,63}$` and is unique.
- `name` is non-empty after trimming.
- Entries follow the `chain` entry rules. No two entries in a combo share a provider and model, and no entry names provider `combo`.
- An empty `entries` list is allowed.

`chain` also refuses provider `combo`. Combos share `codes`, `defaultCooldownMs`, `maxCooldownMs`, and `allowTextOnlyWithImages` with the chain. `returnToPrimary` applies only to the global chain. Combos and the chain live in one namespace, so the editor saves both through the one `llm-fallback` config form and `settings.mutate` (`packages/client/ui-settings/src/client/config-form.ts:115-139`).

### Virtual route `combo`

- **Registration.** llm-fallback registers the route with `ctx.llm.registerAdapter(['combo'], adapter)` once `combos` is non-empty; until then the route stays dormant. A `loader/volatile-update` listener calls `replace` after every edit. `replace(['combo'])` emits `llm/adapters-updated` (`packages/llm/llm/src/index.ts:457-465`); `replace([])` runs when the last combo is removed. This follows pi-ai's dormant registration (`packages/llm/llm-pi-ai/src/index.ts:285-318`).
- **`providerInfo('combo')`** returns `{ id: 'combo', name: 'Combos', virtual: true }`.
- **`listModels('combo')`** returns one `LlmModelInfo` per combo that has at least one entry: `{ provider: 'combo', id, name, description }`. `description` joins the entries' model names in order with ` → `, or uses the model id when the provider does not list the model.
- **`resolveModel('combo', id)`**:
  - throws `UNKNOWN_MODEL` for an undeclared id and `COMBO_EMPTY` for an empty combo;
  - otherwise returns `{ provider: 'combo', id, name }` with the `context`, `defaultMaxTokens`, and `inputModalities` of the first entry whose `ctx.llm.resolveModelInfo` resolves;
  - returns no `reasoning`, so a combo selection with an effort is refused by `resolveCallConfig`;
  - returns no capabilities, and does not throw, when no entry resolves. The catalog resolves every listed model and turns one rejection into a failure of the whole group (`packages/api/session-controller/src/catalog.ts:20-58`), so a throw would hide every combo.
- **`stream`** re-enters `ctx.llm.stream()` on the first resolvable entry, with that entry's offered effort, without cooldowns or events. Agent requests never reach it, because they are rewritten before `prepareCall`. Only direct callers that read the default model reach it.

### Errors

| Code | Raised by | Meaning |
| --- | --- | --- |
| `UNKNOWN_MODEL` (existing) | combo adapter, `agent/request` listener | `combo/<id>` names no declared combo. |
| `COMBO_EMPTY` (new) | combo adapter, `agent/request` listener | The combo has no entries. |
| `COMBO_EXHAUSTED` (new) | combo adapter, `agent/request` listener | No entry is eligible. The message names the combo and each entry's reason. |

These codes are raised before any request is sent. They are not in the default `codes` and are not retryable, so neither llm-retry nor a fallback acts on them.

### Event `llm/combo`

```ts ignore-check
type ComboId = Branded<'ComboId'>

interface LlmComboEventData {
  comboId: ComboId
  phase: 'routed' | 'switched' | 'exhausted'
  turn: number
  step: number
  from?: FallbackRoute
  to?: FallbackRoute
  failure?: LlmFailure
  cooldownUntil?: number
  skipped: { route: FallbackRoute; reason: FallbackSkipReason }[]
}
```

- **`routed`.** The `agent/request` listener writes it before the `request/header` of a request whose entry differs from the projection's serving entry for this combo. `from` is the previous serving entry; it is absent on the first routing after a selection. The event has no `failure`.
- **`switched`.** The `agent/request-error` listener writes it. `from` is the failed entry, and `to` is the retried entry with the effort actually requested. `failure` and `cooldownUntil` describe `from`.
- **`exhausted`.** It is written once when no entry is eligible. After a failure it carries `from`, `failure`, and `cooldownUntil`. When it is written while a request is being prepared, it carries none of the three.
- **`skipped`.** It lists, in entry order, every entry passed over before `to`, or every entry for `exhausted`.

The event is non-surface, log-only, and required on read, like `llm/fallback`, and message derivation ignores it.

It is a new type and not new phases of `llm/fallback`. An older reader's `applyFallbackEvent` has no default branch (`packages/llm/llm-fallback/src/projection.ts:98-122`), so an unknown phase would leave its state `undefined`. An unknown event type is refused before execution instead.

### Projection `llmFallback`

The state gains `combo?: { id: ComboId; route?: FallbackRoute; returnAt?: number }`, and `stateVersion` becomes 2. The fold:

| Event | Effect |
| --- | --- |
| `routed`, `switched` | Set `combo` to the event's id and `to`. |
| `exhausted` | Keep the serving route. |
| `switched`, and `exhausted` with a failure | Store the cooldown of `from` in the shared `cooldowns`, under the same key as llm/0002. |
| `model/selection` | Clear `combo` along with `primary` and `active`. Keep `cooldowns`. |

`returnAt` is the earliest cooldown end among the event's `skipped` entries with reason `cooling`. Combo events never set `primary` or `active`. The wire view gains `combo?: { id, route?, returnAt? }`.

### Listener obligations

These change llm/0002's listeners.

- **`agent/request`** (Host level, `prepend: true`). After `next()`, the proposal is a combo request in two cases: it names provider `combo`, or the projection has a combo and the proposal equals its serving entry or an entry that already failed in this step. For a combo request, the listener:
  1. Resolves the combo from the Config snapshot, failing with `UNKNOWN_MODEL` or `COMBO_EMPTY` as listed under [Errors](#errors).
  2. Picks the first eligible entry.
  3. Appends `routed` when the entry changed.
  4. Returns the proposal with the entry's route and offered effort (`withRoute` and `offeredRoute`, `packages/llm/llm-fallback/src/index.ts:181`, `:191`).

  With no eligible entry, it appends `exhausted` and throws `COMBO_EXHAUSTED`. The loop records the error as the turn's `turn/end` error (`packages/core/agent-loop/src/agent.ts:564-613`).

  A combo removed from the Config but reached only through its serving entry passes the proposal through as an ordinary route. Other proposals keep llm/0002's handling.
- **`agent/request-error`** (Host level). The guards are unchanged: downstream first, `always` mode, and `codes`. When the failed route is the combo's serving entry, the listener decides among that combo's entries only and appends `switched` or `exhausted`. It never consults `chain`.
- **`system-prompt/assemble`** (Host level, `prepend: true`). When the assembled `provider` and `model` variables name a combo or its serving entry, it rewrites them to the entry that the same resolution picks at assembly time.

### Model-selection notice

`installModelSelection` (`packages/core/agent/src/model-selection.ts:113-126`) adds no `[model changed: …]` notice when the assembled selection names a route that `ctx.llm.listProviders()` marks `virtual`. Without this rule the notice would fire at every step, because no request header ever names `combo/<id>`.

### Session-log impact

- **New event.** `SessionEventMap` gains the member `llm/combo`. `SESSION_FORMAT_VERSION` does not change. Adding an ordinary event type is an established `same-version` change ([compatibility rules](../../docs/persistence-changes/README.md#compatibility-rules)). Older builds refuse such a log before execution, and the persistence record says so.
- **Combo selections.** `model/selection` may name `{ provider: 'combo', model: <id> }` with its schema unchanged. Every `request/header` names a concrete entry. So usage accounting, replay, and session-reference see real routes.
- **No model-visible input is added.** A change of entry is logged by `request/header` (`reason: 'change'`) and `request/context`.

### Client contributions

- **ui-model-selection.** It orders the `combo` group first (`packages/client/ui-model-selection/src/client/provider-order.ts:8`). It localizes the group's name by its id, as it does for `deepseek-account` (`packages/client/ui-model-selection/src/client/index.ts:55`). It shows each combo's `description` as its summary. Combos publish no reasoning metadata, so they show no effort control.
- **ui-chat.** The `model-fallback` node (`packages/client/ui-chat/src/client/conversation-nodes/model-fallback.ts`) also matches `llm/combo`, with one row per combo and step. A `routed` event without `from` renders nothing.
- **ui-llm-limits.** The FallbackChip in `conversation.composer.dock` (F2 UI, pending) also reads the wire view's `combo`. It shows:
  - the combo's display name from the model catalog;
  - the serving entry;
  - `returnAt`, while it is in the future.

## Design

### Why a virtual route

`session.selectModel` validates a selection with `requireModel` and `ctx.llm.resolveCallConfig` (`packages/api/session-controller/src/commands.ts:157-189`). `requireModel` (`:437`) accepts only a provider that `listProviders()` includes and whose `listModels` names the model (`catalog.ts:80`). A registered route makes a combo selectable everywhere a model is: the picker, `/model`, the SDK, and the default model. It needs no second selection type.

Rejected alternatives:
- **A `combo/selection` event, or a `ModelSelection.combo` field.** Every selection consumer, from the picker to the default model, headless, and the SDK, would need a second shape.
- **Copying a combo into the global chain on pick.** It rewrites the user's chain and loses the name.

### Resolution and recognition

One function resolves a combo. In entry order, it takes the first entry that is not cooling and that llm/0002's `skipReason` does not skip (`packages/llm/llm-fallback/src/index.ts:248`). An entry is cooling when its cooldown ends after `now` or when it already failed in this step.

All three listeners use this function, so assembly, request, and switch apply the same rules. Resolution at request time can still differ from assembly when a cooldown ends or the context estimate changes between them. Then that step's system prompt names the earlier pick, which is llm/0002's accepted trade-off.

Recognition by serving entry covers Sessions without a pending pick:
- **Default-model Sessions.** With no pending pick, the Session-local selection returns the last logged header (`packages/api/session-controller/src/agent.ts:299-314`). In a Session that started from the default model `combo/work`, the second request therefore proposes the entry that served the first.
- **Explicit picks.** An explicit combo pick stays pending, because no request header ever matches `combo/<id>` (`packages/api/session-controller/src/model-selection-projection.ts:35-68`). The combo is therefore proposed at every step.
- **Headless Sessions.** They propose their fixed default at every step (`packages/bundle/headless/src/index.ts:334-342`).

### Interaction with the global chain

A combo Session never starts an llm/0002 episode, and an explicit selection clears both an episode and a combo, so the two never coexist. When a combo entry fails, the recovery listener checks the combo first and returns without reading `chain`. The chain's own entries cannot name `combo`.

### Returning to an earlier entry

llm/0002 restores only the primary, and only at a turn's first step. A combo instead resolves again at every request, so an earlier entry whose cooldown ended serves the next step. The order is the user's stated preference.

The costs:
- a prompt-cache restart at each change;
- at most one failed request per cooldown period on an entry that is still limited.

### Subagents

A non-fork child starts on the parent's latest header route (`packages/subagent/subagent/src/child-agent.ts:59-84`). That route is a concrete entry, so the child routes as an ordinary model, and the global chain applies. A fork child's seeded log carries the parent's `model/selection` and `llm/combo` events, so it continues the combo with its own cooldowns.

### Accepted trade-offs

- A switched attempt's system prompt still names the failed entry for that step, as in llm/0002.
- No `[model changed]` notice marks a move into a combo or between its entries. As for llm/0002 switches, the persona variables are the model's only signal.
- A request-time `COMBO_EXHAUSTED` ends the turn even when the earliest cooldown ends seconds later. llm/0001's resume is keyed to provider limit codes ([Open questions](#open-questions)).

### Privacy

A combo sends the conversation only to routes the user listed, each with its own configured credential. The chat shows every change of entry, and no combo exists by default. The implementation extends the Model requests item of [docs/privacy.md](../../docs/privacy.md) and its Chinese counterpart: a combo's requests go to its entries in order.

## Risks and mitigations

- **Listener order drift.** llm/0002's loader composition test also asserts that session-reference observes the combo's rewritten variables.
- **A combo hides which provider received the conversation.** The chip, the rows, and every `request/header` name the entry. The usage dashboard attributes tokens to entries, not combos.
- **Stale entries after a provider is removed.** `unroutable` skips them, the editor flags them (client/0004), and `COMBO_EXHAUSTED` names each reason.
- **One combo failing the catalog.** `resolveModel` never throws for routability.
- **Older builds refuse new logs.** The same-version record covers this. Nothing is written until the user creates and picks a combo.
- **The picker shows an entry instead of the combo** in a Session started from the default model. This is open question 1; routing is unaffected.

## Rollout

The feature ships inert: `combos` defaults to `[]`, so no route is registered and no listener changes behavior.

- **P1 (Host)** adds the Config field, the virtual route, the event and projection change, the listeners, the `virtual` flag and notice rule, the error codes, the persistence record, the privacy line, README updates, and the session snapshot `model-combo-switch` with both SDK expected outputs.
- **P2 (Client)** adds the picker group, the chat rows, and the chip. The chip extends the FallbackChip (F2 UI, pending) and lands with or after it. The combo editor ships with client/0004.

Nothing breaks for existing users, so no upgrade-guide entry is needed.

## Implementation plan

1. Add `LlmProviderInfo.virtual`, copy it in `prepareRoutes`, and export `COMBO_EMPTY` and `COMBO_EXHAUSTED` from `squid-llm`.
2. Add contract tests for the `combos` rules and the `chain` refusal of `combo` first, then the field and its transform.
3. Add `ComboId`, declare `llm/combo`, and extend the projection with `combo` and `stateVersion: 2`.
4. Register the dormant `combo` route and replace its routes on `loader/volatile-update`.
5. Extract one resolution function and extend the three listeners, keeping every llm/0002 test green.
6. Add the `virtual` notice rule in `installModelSelection`.
7. Record the persistence change and the `model-combo-switch` snapshot. Update the privacy line and the README files.
8. Client: the picker's group order and label, the ui-chat node, the chip with English and Chinese copy, and a `snapshots/web/` rendering that borrows `model-combo-switch`.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/llm/llm-fallback/tests/combo-route.spec.ts` | ☑ |
| AC-2 | `packages/llm/llm-fallback/tests/combo-route.spec.ts` (live edits) | ☑ |
| AC-3 | `packages/llm/llm-fallback/tests/config.spec.ts` | ☑ |
| AC-4 | `packages/llm/llm-fallback/tests/combo-selection.spec.ts` (the `selectModel` checks at the runtime boundary: `listProviders`, `listModels`, `resolveCallConfig`) | ☑ |
| AC-5 | `packages/llm/llm-fallback/tests/combo-routing.spec.ts`, `snapshots/session/model-combo-switch` | ☑ |
| AC-6 | `packages/llm/llm-fallback/tests/combo-routing.spec.ts` (skip reasons) | ☑ |
| AC-7 | `packages/llm/llm-fallback/tests/combo-switch.spec.ts`, `snapshots/session/model-combo-switch` | ☑ |
| AC-8 | `packages/llm/llm-fallback/tests/combo-routing.spec.ts` (return after cooldown) | ☑ |
| AC-9 | `packages/llm/llm-fallback/tests/combo-switch.spec.ts` (exhausted) | ☑ |
| AC-10 | `packages/llm/llm-fallback/tests/combo-switch.spec.ts` (global chain isolation) | ☑ |
| AC-11 | `packages/llm/llm-fallback/tests/combo-routing.spec.ts` (persona), `packages/core/agent/tests/model-selection.spec.ts` | ☑ |
| AC-12 | `packages/llm/llm-fallback/tests/combo-selection.spec.ts` (default model, headless) | ☑ |
| AC-13 | `packages/llm/llm-fallback/tests/combo-route.spec.ts` (capabilities, direct stream) | ☑ |
| AC-14 | `packages/client/ui-model-selection/tests/model-select.client.spec.tsx`, `packages/client/ui-chat/tests/model-fallback-node.client.spec.ts`, `packages/client/ui-llm-limits/tests/fallback-chip.client.spec.tsx`, `apps/web/tests/model-combo-switch.e2e.ts` | ☑ |
| AC-15 | `packages/llm/llm-fallback/tests/persistence.spec.ts` | ☑ |
| AC-16 | `packages/llm/llm-fallback/tests/subagent.spec.ts` | ☑ |

Each test name contains its criterion ID. The `model-combo-switch` session snapshot was authored on Windows, where the headless replay differs only in the runtime-context working directory (a Windows-only normalization gap shared by every headless scenario); its Linux replay is still to be confirmed. Its Web rendering has no `ui.expected.md` golden yet: in replay mode the row, phase, and reply checks pass and the test stops at the missing golden, which a Linux `SQUID_SNAPSHOT=refresh pnpm run test:web` generates. The existing TypeScript (`snapshots/sdk/`) and Python (`scripts/snapshots/python-sdk-single-exe/`) SDK expected outputs do not change, because no shipped composition declares a combo. Additional checks: the loader composition test in `packages/llm/llm-fallback/tests/loader-composition.spec.ts`, `pnpm run test:snapshot -t model-combo`, `pnpm run gen-persistence-catalog` with `pnpm --silent run verify-persistence-changes --json`, and the root `AGENTS.md` gates, plus `test:gui`, `test:web` in replay mode, and `verify-client-ui-i18n` for P2.

## Implementation notes

- The `agent/request` listener cannot see the images of the batch being prepared, because the batch is committed after request preparation. A prepended `agent/pre-step` listener records whether the step admits images, and the `image-input` skip reads that record.
- In the loader composition, a `agent/request` listener prepended before llm-fallback runs outside it and sees `combo/<id>`; `resolveModelInfo('combo', id)` answers with the first resolvable entry's capacity, so session-reference budgets against that entry and not the serving one.
- Session snapshots normalize `cooldownUntil` in `llm/fallback` and `llm/combo` data to `0`, since it follows the wall clock.
- The chain editor does not offer the `combo` route as a fallback provider.

## Open questions

None of these was settled with the owner. The implementation takes the conservative reading below each one, and the status stays `approved` until the owner confirms them.

1. **Picker in default-model Sessions.** After the first request, the model-selection view's `next` is the serving entry (`model-selection-projection.ts:65`), so the picker shows the entry and not the combo. Proposal: ui-model-selection shows the combo as current while the `llmFallback` view has a combo whose serving entry equals `next`. *Interim:* not implemented; the picker shows the serving entry, and the composer chip names the combo.
2. **Non-fork subagents.** Should a child of a combo Session inherit the combo instead of its serving entry? That would need `child-agent.ts` to read the parent's projection. *Interim:* no; a non-fork child starts on the serving entry as an ordinary route, and a fork inherits the combo through the copied events (AC-16).
3. **Notice rule.** Is it final to suppress the `[model changed]` notice for virtual routes? The alternative is for llm-fallback to add a notice when a user pick moves a Session into a combo whose first entry differs from the last route. *Interim:* suppressed for every virtual route, as AC-11 states.
4. **Summary shape.** The Host joins model names with ` → `. Should the client compose the summary, so separators are localized and long combos are shortened? *Interim:* the Host joins the names; the picker shows the description unchanged.
5. **Resume.** Should llm/0001's resume-at-reset treat a `COMBO_EXHAUSTED` that only cooling entries caused as a limit that resets at the earliest cooldown end? *Interim:* no; `COMBO_EXHAUSTED` is not a resume trigger.
