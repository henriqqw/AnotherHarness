# 0001 — Honest rate-limit awareness and resume at reset

| Field | Value |
| --- | --- |
| Status | implemented |
| Area | llm (squid-llm, llm-pi-ai, llm-deepseek, new llm-limit-resume), client (ui-conversation, ui-chat, ui-settings-account, ui-llm-limits) |
| Owner | henriqqw |
| Created | 2026-12-14 |
| Related | [bounded LLM request recovery](../../.agents/notes/implemented/architecture/2026-06-21-bounded-llm-request-recovery.md), [ignorable external Session events](../../.agents/notes/implemented/architecture/2026-08-30-retain-ignorable-external-session-events.md), [privacy](../../docs/privacy.md), [spec privacy/0002](../privacy/0002-user-data-privacy-by-default.md), `specs/llm/0002-user-configured-model-fallback.md` (drafted in parallel) |

## Problem

When a provider refuses a request because a rate limit or quota is reached, the Chat shows a red failure row and, for `QUOTA` and `ACCOUNT_QUOTA` only, a frame-wide toast. Nothing tells the user when the limit resets, even when the provider said so. `squid-llm-retry` waits out a provider delay only up to its `maxDelayMs` (10 s by default, `llm-retry/src/index.ts:227-235`); a longer delay ends the turn with the delay recorded in `LlmFailure.providerRetryAfterMs` on `turn/end` (`core/session/src/types.ts:212`), and no client reads it. `RATE_LIMIT` shows the raw provider text and raises no toast. The user has to guess when to retry and come back to type "continue".

The pi-ai adapter cannot supply those facts. pi-ai flattens provider errors to a message string, so `classifyPiAiError` (`llm-pi-ai/src/stream.ts:34-68`) matches text, and pi-ai's SDK-based APIs (OpenAI, Azure OpenAI, Anthropic) call `onResponse` only after a successful response. The adapter therefore never fills `status`, `providerRetryAfterMs`, or `requestId`, although the bounded-recovery Agent Note requires adapters to extract them. Only the DeepSeek transport parses the `Retry-After` and request-id headers (`llm-deepseek/src/transport.ts:36-38`).

## Goals

- Show when a provider limit resets, to the minute in the active locale, for `RATE_LIMIT`, `QUOTA`, and `ACCOUNT_QUOTA` failures whose provider reported a delay.
- Give `RATE_LIMIT` localized copy and the frame-wide toast for live failures.
- Fill `status`, `providerRetryAfterMs`, and `requestId` on pi-ai routes whose API accepts a custom `fetch`, through one header parser shared with the DeepSeek transport.
- Resume the conversation at the reset time when the user chooses it: on a click by default (`ask`), without a click when enabled (`auto`), never when `off`.

## Non-goals

- Circumventing provider limits: no identity rotation, key pooling, or client impersonation.
- Switching models when a limit is reached; `specs/llm/0002-user-configured-model-fallback.md` owns that.
- Estimating a reset time the provider did not report, or polling provider usage endpoints.
- Changing `squid-llm-retry` policy or its defaults.
- Resuming subagent Sessions, or resuming in profiles that do not mount `schedule` (headless, SDK, ACP); those profiles get the shared parser and the pi-ai facts only.

## User-visible behavior

- **Failure row (Web and Desktop).** A turn that ended with `RATE_LIMIT`, `QUOTA`, or `ACCOUNT_QUOTA` and a provider-reported delay shows the localized failure copy followed by "Resets at 14:05". The reset time is the `turn/end` time plus `providerRetryAfterMs` on the Host clock, formatted with `Intl.DateTimeFormat` in the active locale; a reset on another local day also shows the date. Without a delay, the row shows the same copy without a reset time. `RATE_LIMIT` gets localized copy in place of the raw provider message.
- **Toast.** A live `RATE_LIMIT` failure raises the frame-wide notice that `QUOTA` raises today, with the reset time when known. Opening, replacing, or paging history raises no notice.
- **Resume at reset.** The latest turn's failure row offers a resume when the reset time is known and no later than `maxDelayMs` after the failure:
  - `ask` (default): a "Resume at 14:05" button; clicking it schedules the resume.
  - `auto`: the resume is scheduled without a click. When the Host has not scheduled it two seconds after the row appears, for example after a Host restart or a switch to `auto` after the failure, the row offers the `ask` button.
  - `off`: no button, and nothing is scheduled.
  - A scheduled resume shows "Resume scheduled for 14:05" and a Cancel button in every mode, so it stays cancellable after a switch to `off`.
- At the reset time the Session receives a scheduled message carrying the configured resume prompt, and the agent continues. Until then the resume is listed on the Automation tasks page like any reminder.
- Sending a message, clicking Cancel, archiving with "stop and archive", or deleting the task on the Automation tasks page cancels a pending resume, and the row returns to its unscheduled state. A plain archive is refused while the resume is pending, as for any active reminder.
- In `auto`, after `maxConsecutiveResumes` resumes with no user message in between, nothing more is scheduled without a click and the row offers the `ask` button.
- **Settings.** A "Resume after a provider limit" card from `ui-llm-limits` at the bottom of **Settings → Models** chooses Off, Ask, or Automatic.
- **Headless, SDK, ACP.** No UI change; pi-ai failures carry the same facts on `turn/end` that DeepSeek failures carry.

## Acceptance criteria

- **AC-1** — Given a turn that ended with `RATE_LIMIT`, `QUOTA`, or `ACCOUNT_QUOTA` and a positive finite `providerRetryAfterMs`, when the Chat renders its failure row in `en` or `zh`, then the row shows the code's localized copy and the reset time `turn/end.time + providerRetryAfterMs` to the minute, with the date when it falls on another local day; given the same codes without that field, then the row shows the same copy and no reset time.
- **AC-2** — Given a bound Session, when a `turn/end` with a `RATE_LIMIT` error is appended live, then the frame-wide notice shows the rate-limit copy and, when known, the reset time; when the same event arrives through a history replacement or page, then no notice is raised.
- **AC-3** — Given the `ui-settings-account` entry on `shell.quota-notice`, when notices for `ACCOUNT_QUOTA`, `QUOTA`, and `RATE_LIMIT` are offered, then it claims `ACCOUNT_QUOTA` only and the other two render the generic Toast.
- **AC-4** — Given a pi-ai `anthropic-messages` route against `squid-llm-mock-server` answering 429 with `retry-after` and `x-request-id`, when the request fails, then the error finish carries code `RATE_LIMIT`, `status` 429, `providerRetryAfterMs` equal to the header delay, and the header value as a `ProviderRequestId`; given a 429 whose body reports insufficient quota, then the code is `QUOTA` with the same status and request id, and a `providerRetryAfterMs` only when the response reported a delay.
- **AC-5** — Given a pi-ai route whose API is `google-generative-ai`, `google-vertex`, or any API outside the allowlist, when the adapter calls `streamSimple`, then the options carry no `fetch` and the request behaves as it does today.
- **AC-6** — Given a proxy installed by `squid-http-proxy`, when a pi-ai request is sent through the observing `fetch`, then the proxy receives the request.
- **AC-7** — Given mode `auto` and a top-level Session whose latest turn ends with a code in `codes` and a reset time within `maxDelayMs`, when the `turn/end` is appended, then exactly one schedule task is created for the reset time and one `llm/limit-resume-scheduled` event is logged with `trigger: 'auto'`; a repeated notification for the same turn creates nothing.
- **AC-8** — Given a pending resume in a loaded Session, when the user sends a message, clicks Cancel, or archives the Session with stop, then the task is deleted and `llm/limit-resume-cancelled` is logged with reason `user-message`, `user-cancel`, or `archived`.
- **AC-9** — Given a pending resume, when its time arrives, then the Session logs a `user/message` whose source kind is `schedule` and whose text carries `resumePrompt`, and a new turn starts.
- **AC-10** — Given mode `auto` and `maxConsecutiveResumes` uncancelled resumes logged since the latest user-sourced `user/message`, when another eligible failure ends a turn, then no task is created, nothing is logged, and the row offers the `ask` button.
- **AC-11** — Given mode `off`, when an eligible failure ends a turn, then no task is created, nothing is logged, and no button is shown; given mode `ask`, then nothing is scheduled until the user clicks the button, and the click logs `trigger: 'ask'`.
- **AC-12** — Given a subagent Session (`origin: 'subagent'` or `delegationDepth` above zero), when an eligible failure ends its turn in `auto` or the schedule Remote is called for it, then no task is created and nothing is logged.
- **AC-13** — Given an uncancelled resume whose task no longer exists and after which no turn started (deleted on the Automation tasks page, or removed by an archive while the Session was not loaded), when the plugin observes `schedule/changed` or restores the Session, then it logs `llm/limit-resume-cancelled` with reason `task-missing`.

## Contracts

**`squid-llm` — shared header parser.** `parseProviderHeaders(headers: Headers, options: { now: number; requestIdHeaders?: readonly string[] })` returns `Pick<LlmFailure, 'providerRetryAfterMs' | 'requestId'>`. It reads `retry-after-ms` as milliseconds first, then `retry-after` as delta-seconds or an HTTP-date relative to `now`, and keeps only a positive finite delay. It returns the first non-empty value among `request-id`, `x-request-id`, and the caller's extra names as a `ProviderRequestId`. The DeepSeek transport replaces its inline parsing with it and passes `x-deepseek-request-id`. `LlmFailure` is unchanged, so `turn/end` and `llm/retry` keep their persisted types.

**`squid-llm-pi-ai` — observed response facts.**

- For each `streamSimple` call (`llm-pi-ai/src/adapter.ts:402-411`) whose `model.api` is in the allowlist, the adapter passes a per-request observing `fetch`. The allowlist is the pi-ai 1.0.2 chat APIs that hand `options.fetch` to their HTTP client: `openai-completions`, `openai-responses`, `azure-openai-responses`, `openai-codex-responses` (SSE only; its WebSocket transport never calls `fetch`), `anthropic-messages`, `mistral-conversations`, and `pi-messages`. `google-generative-ai` and `google-vertex` throw on a custom `fetch`, `bedrock-converse-stream` never calls it, and an unknown API gets none.
- The observing `fetch` calls `globalThis.fetch(input, init)`, read at call time, so the undici global dispatcher that `squid-http-proxy` installs keeps routing the request; it passes no `dispatcher`, which `verify-no-bare-dispatcher` rejects. It returns the `Response` unchanged and never reads or clones its body. It records the request id of the latest response, and the status and parsed delay of the latest response with status 400 or above. Because the adapter sets `maxRetries: 0` (`adapter.ts:141`), that response is the one that failed.
- The error branch of `mapStopReason` (`stream.ts:123-126`) merges the recorded facts into its `LlmFailure`. After the unchanged context-overflow check, a recorded status selects the code in the DeepSeek transport's order (`transport.ts:29-35`): 401 or 403 `AUTH`; quota text or 402 `QUOTA`; 429 `RATE_LIMIT`; 400 or 413 `INVALID_REQUEST`; 500 or above `SERVER`. Without a recorded status, or for another status, `classifyPiAiError` decides as it does today.

**New package `squid-llm-limit-resume`** (`packages/llm/llm-limit-resume`), a Host plugin mounted by the `web-app` bundle after `schedule`. Every Config field is volatile and validated at load:

| Field | Type | Default | Validation |
| --- | --- | --- | --- |
| `mode` | `'off' \| 'ask' \| 'auto'` | `'ask'` | one of the three |
| `codes` | `string[]` | `['RATE_LIMIT', 'QUOTA', 'ACCOUNT_QUOTA']` | non-empty, unique, non-empty items |
| `resumePrompt` | `string` | asks the model to continue only unfinished work, safe to repeat | non-empty after trimming |
| `resumeTitle` | `string` | `'Resume after provider limit'` | non-empty after trimming, at most 120 characters (the schedule title rule) |
| `maxConsecutiveResumes` | `number` | `3` | integer of at least 1 |
| `maxDelayMs` | `number` | `86_400_000` (24 h) | positive safe integer |

**Session events.** The package declares two `SessionEventMap` members and exports their payloads from a browser-safe `./types` subpath, as `squid-llm-retry` does (`llm-retry/src/types.ts`). A browser-safe `./client` subpath also exports the eligibility rule; `packages/client/tsdown.client.ts` lists it in `INLINE_SAFE`, so the client bundle inlines it. Both are non-surface and never model-visible; the model sees only the schedule's logged `user/message`.

| Event | Payload |
| --- | --- |
| `llm/limit-resume-scheduled` | `resumeId: LimitResumeId`, `turn: number`, `at: number` (Unix epoch ms), `scheduleId: ScheduleId`, `trigger: 'ask' \| 'auto'`, `failure: LlmFailure` |
| `llm/limit-resume-cancelled` | `resumeId: LimitResumeId`, `reason: 'user-message' \| 'user-cancel' \| 'archived' \| 'task-missing'` |

`LimitResumeId` is `Branded<'LimitResumeId'>`. The events are ordinary, required-on-read members, not `ignorable`: `Session.append` never writes that marker, and `appendPluginRecord`, its only writer, accepts callers under `packages/experimental/` only (`verify-plugin-record-callers`). Adding an ordinary event type is a `same-version` change under the [compatibility rules](../../docs/persistence-changes/README.md#compatibility-rules), recorded through the [persistence-change procedure](../../docs/cookbook/reviewing-persistence-type-changes.md). Every build that contains the declarations reads them whether or not the plugin is mounted; a build from before this change refuses a Session that contains them before execution. `SESSION_FORMAT_VERSION` does not change.

**Remote `llmLimitResume`.** `schedule({ sessionId, turn })` returns `{ resumeId, at }`; for a turn that already has a pending resume it returns that resume, in every mode. `cancel({ sessionId, resumeId })` returns `{ cancelled: boolean }`, false when the resume was no longer pending. Both fail with `session/not-found`; `schedule` also fails with `limit-resume/not-eligible`, whose details carry `reason: 'off' | 'subagent' | 'not-latest' | 'code' | 'no-reset-time' | 'too-far'`.

**`squid-client-ui-conversation`.** `TurnErrorNode` (`ui-conversation/src/client/contract/records.ts:130-142`) gains `resetAt?: number`, Unix epoch ms, present only for the three codes with a positive finite delay.

**`squid-client-ui-chat`.**

- `QuotaNoticeCode` (`ui-chat/src/client/contract/slots.ts:64-65`) becomes `'QUOTA' | 'ACCOUNT_QUOTA' | 'RATE_LIMIT'`, and `QuotaNoticeState` (`:67-73`) and `QuotaNoticeOwnerProps` (`:89-104`) gain `resetAt?: number`. The type names and the `shell.quota-notice` key (`:432`) stay. Registrants select by code, so the change is additive for them; `ui-settings-account` selects `ACCOUNT_QUOTA` (`ui-settings-account/src/client/index.ts:242-244`).
- New list slot `conversation.chat.turn-error-actions`, scope `session`, named like `conversation.chat.assistant-actions`. Its owner is `{ node: TurnErrorNode; latest: boolean; formatTime: (at: number) => string }`, where `latest` says whether the node's turn is the Session's latest turn and `formatTime` formats an instant as the row formats its reset time. With no entries, the failure row is unchanged.
- New dictionary keys in `zh` and `en`: `message.failure.rateLimit`, and `message.failure.resetsAt` with `{message}` and `{time}` placeholders.
- The client slot catalog is generated and is regenerated with `gen-client-catalog`.

**`squid-client-ui-llm-limits`.** Whichever of this spec and `specs/llm/0002-user-configured-model-fallback.md` lands first creates the package; step 3 lands first and creates it with only the resume control. A `settings.models.footer` card edits `mode` through the `llm-limit-resume` config form, and a `conversation.chat.turn-error-actions` entry renders the ask button, the scheduled state, and Cancel. Both entries exist only while the Host serves that config form; the Host plugin turns off the generated settings page for its namespace. The entry applies the shared eligibility rule to the Session's `llmLimitResume` projection view. In `auto`, while the rule expects the Host to schedule the turn by itself, it waits `AUTO_GRACE_MS` (2 s) before it offers the button, because the Host schedules nothing for a failure it saw before a restart or before the switch to `auto`.

## Design

**Display.** `failureFrom` (`ui-chat/src/client/conversation-nodes/turn-error.ts:31-46`) computes `resetAt` from the `turn/end` event's `time` and the failure's `providerRetryAfterMs`, after checking that the value read from the log is a positive finite number. `failureMessage` (`ui-chat/src/client/chat/MessageItem.tsx:50-59`) adds the `RATE_LIMIT` copy and appends the reset text. The `apply.ts` listener (`:107-110`) already reacts only to `append` changes; it adds `RATE_LIMIT` and carries `resetAt` into the notice state, and `QuotaNoticeHost` (`QuotaNoticeHost.tsx:14-27`) picks the copy by code. No display path needs a new event, because `turn/end` holds both inputs.

**Eligibility.** The plugin, its Remote, and the client button use one rule. A failure is eligible when the Session is top level (the test in `deliverables/workspace-changes/src/index.ts:61-64`; `schedule.create` would also refuse it with `subagent_session`, `schedule/src/index.ts:252-253`), its turn is the Session's latest turn, the turn ended with `reason.kind === 'error'` and a code in `codes`, the delay is a positive finite number, the reset is at most `maxDelayMs` after the failure, and no resume is pending. A turn with a pending resume reports it before the mode is checked, so the resume stays visible and cancellable in every mode. A failure without a reported delay is never eligible, so a DeepSeek `QUOTA` for insufficient balance, which does not reset by itself, never schedules.

**Scheduling.** The plugin listens to `session/event` for `turn/end`. In `auto`, for an eligible failure whose turn has no earlier `llm/limit-resume-scheduled`, and while the consecutive count is below `maxConsecutiveResumes`, it calls `ctx.schedule.create(sessionId, { at, title: resumeTitle, prompt: resumePrompt })` (`schedule/src/index.ts:228`) with `at` as an RFC 3339 UTC instant. Schedule requires a strictly future `at` (`schedule/src/domain.ts:319-320`), so a reset time that has already passed uses `after_seconds: 1`. The plugin then appends `llm/limit-resume-scheduled`. It appends from its own asynchronous continuation, never inside a `session/event` dispatch, because `Session.append` rejects a reentrant append. Operations for one Session run in FIFO order, so a user message that arrives while `create` is in flight cancels the resume after it is logged.

**Delivery.** The schedule runtime (`schedule/src/runtime.ts:85-165`) resolves the Agent, calls `followup` with a `user/message` whose source kind is `schedule` and whose text is the fixed reminder framing around `resumePrompt` (`schedule/src/domain.ts:1868-1876`), flushes the Session, and then marks the task inactive. A Host that stops after the flush and before that write delivers the message again after restart, so `resumePrompt` must be safe to repeat.

**Resume state.** The Host treats a resume as pending while it has no `llm/limit-resume-cancelled` and its task is active in `ctx.schedule.catalog()`; an inactive task has delivered. The plugin folds both events into the `llmLimitResume` session projection, whose view the client reads. The client shows the scheduled state on the latest turn's failure row when that turn has an uncancelled `llm/limit-resume-scheduled`; once the resume delivers, a new turn starts and the row is no longer the latest. The consecutive count is the number of uncancelled `llm/limit-resume-scheduled` events after the latest `user/message` whose source kind is `user`; it limits only scheduling without a click.

**Cancellation.**

| Trigger | Detection | Reason |
| --- | --- | --- |
| The user sends a message | `session/event` with a `user/message` whose source kind is `user`, the test `session-controller/src/index.ts:206-207` applies before emitting `api-session/activity` | `user-message` |
| The user clicks Cancel | Remote `cancel` | `user-cancel` |
| Archive with stop | `workspace/session-stop`; `schedule` deletes the row itself (`schedule/src/index.ts:199-201`, `:430`), and the plugin logs the reason when the Session is loaded | `archived` |
| The task disappears in any other way | `schedule/changed` (`schedule/src/index.ts:382-390`) and Session restore, when the row is absent from the catalog and no turn started after the resume | `task-missing` |

A plain archive lists the pending resume as schedule activity and is refused until the user chooses to stop and archive (`workspace/src/index.ts:371-375`, `schedule/src/index.ts:188-206`).

**Privacy.** A scheduled resume sends a model request while the user may be away. It is user-caused because the user chose it: a click in `ask`, or enabling `auto` in settings, which the default does not do. `trigger` records which choice applied. The request goes to the provider the conversation already uses, with no new destination, header, or identifier. Step 3 adds this to `docs/privacy.md` under "Model requests".

**Alternatives considered.**

- A failure-time event carrying the reset time: unnecessary, because `turn/end` already holds the event time and the delay.
- `ignorable` plugin records in an experimental package: the feature ships in `web-app`, and migrations retain plugin records only on a best-effort basis.
- pi-ai `onResponse`: its SDK-based APIs call it only after a successful response, while the `fetch`-based ones (`mistral-conversations`, `pi-messages`, Codex SSE) call it before checking the status; the observing `fetch` handles every allowlisted API the same way.
- Parsing delays from the pi-ai error text: the text carries no response headers.
- A timer owned by the plugin: lost on Host restart, invisible on the Automation tasks page, and outside archive admission, all of which `schedule` already provides.
- Importing `ui-chat`'s time formatter into `ui-llm-limits`: the client bundle purity gate rejects runtime imports between client feature packages, so `ui-chat` passes `formatTime` through the slot owner.
- Emitting cancellation from `api-session/activity`: that Remote event belongs to `session-controller`; the plugin applies the same test to `session/event` without depending on the API package.

## Risks and mitigations

- A resume loop spends quota → default `ask`, `maxConsecutiveResumes`, `maxDelayMs`, and cancellation on any user message.
- Duplicate delivery after a Host crash → `resumePrompt` is safe to repeat, and the default prompt asks the model to continue only unfinished work.
- A Host that stops between `schedule.create` and the event append leaves an unlogged task → the task still delivers a logged message; the row shows no scheduled state for it, and the Automation tasks page lists it.
- A browser whose clock or time zone differs from the Host's shows a shifted time → the Host instant is formatted in the browser's zone to the minute; the README states the limitation.
- A build older than this change refuses Sessions that contain the new events → they are written only when a resume is scheduled or cancelled, and the acknowledgement records the refusal.
- A pi-ai upgrade changes which APIs accept `fetch` → the allowlist is tied to the pinned pi-ai version, and AC-5 tests every excluded API.
- The observing `fetch` could break SDK error parsing or streaming → it never reads the body, and AC-4 runs the real SDK against a mock server.
- Widening `QuotaNoticeCode` breaks an exhaustive switch over it → no consumer in the repository has one; registrants select by code.
- `ui-llm-limits` is shared with spec llm/0002 → whichever spec lands first creates the package; step 3 creates it with only the resume control, and spec llm/0002 adds its section to the same card.

## Rollout

The three steps ship in one pull request with this spec. Step 1 changes no configuration and applies to every profile; DeepSeek behavior is unchanged. Step 2 changes only the Web and Desktop client. Step 3 adds the `llm-limit-resume` row to the `web-app` bundle with default `ask`. No migration is needed. Every public type change is additive for existing consumers, so no upgrade-guide entry is required.

## Decisions

Approved by the owner on 2026-12-14 with these answers:

1. The two Session events are ordinary `SessionEventMap` members recorded as a `same-version` change, because only `packages/experimental/` may write `ignorable` records. A build older than this change refuses a Session that contains them.
2. The design adds the `trigger` field to `llm/limit-resume-scheduled`, the `resumeTitle` Config field, and the `task-missing` cancellation reason with AC-13. The slot is named `conversation.chat.turn-error-actions` in place of the planned `conversation.chat.turnError.actions`.
3. `maxDelayMs` defaults to 24 h in both `ask` and `auto`. `maxConsecutiveResumes` defaults to 3 and limits only scheduling without a click.

## Implementation plan

1. **Shared parser and pi-ai facts.** Add the parser to `squid-llm` and use it in the DeepSeek transport; add the observing `fetch`, the allowlist, and the merge in `mapStopReason` to `squid-llm-pi-ai`. Tests for AC-4 to AC-6; update the `squid-llm` and `squid-llm-pi-ai` READMEs (`en`/`zh`) and the owning subsystems page.
2. **UI.** `resetAt` in `TurnErrorNode` and `failureFrom`, the copy in `failureMessage`, the `RATE_LIMIT` notice, the slot types, and the regenerated client slot catalog. Tests for AC-1 to AC-3 and the Web snapshot `rate-limit-reset`.
3. **Resume at reset.** Create `packages/client/ui-llm-limits` unless spec llm/0002 already has (whichever lands first creates it). Add `packages/llm/llm-limit-resume` (Config, events, Remote, listeners), the `conversation.chat.turn-error-actions` slot in `ui-chat`, the mode control and the action entry in `ui-llm-limits`, and the `web-app` bundle row. Record the persistence acknowledgement, check the TypeScript and Python SDK expected outputs (no SDK scenario emits the new events, so neither changes), update `docs/privacy.md` (`en`/`zh`), the package READMEs, and the Agent Note `implemented/feature/2026-12-14-honest-rate-limit-awareness` (`en`/`zh`/`i18n`). Tests for AC-7 to AC-13 and the Web snapshot `limit-resume`. The session snapshot `limit-resume-auto` is deferred: only `web-app` mounts `schedule`, and the headless snapshot harness exits at the end of the turn with no schedule delivery, so `delivery.spec.ts` runs AC-9 through the real schedule runtime and agent loop instead.

## Verification

Each acceptance criterion maps to at least one test whose name contains its ID.

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-chat/tests/conversation-node-definitions.client.spec.ts` (`resetAt` projection), `packages/client/ui-chat/tests/chat-view.client.spec.tsx` (`en`/`zh` copy), `apps/web/tests/rate-limit-reset.e2e.ts` (Web snapshot `rate-limit-reset`) | ☑ |
| AC-2 | `packages/client/ui-chat/tests/quota-notice.client.spec.tsx` | ☑ |
| AC-3 | `packages/client/ui-settings-account/tests/apply.client.spec.ts` | ☑ |
| AC-4 | `packages/llm/llm-pi-ai/tests/limit-facts.spec.ts` (`squid-llm-mock-server` `rate_limit` and `quota_exceeded`), `packages/llm/llm/tests/provider-headers.spec.ts` (parser), `packages/llm/llm-deepseek/tests/runtime.spec.ts` (unchanged DeepSeek facts) | ☑ |
| AC-5 | `packages/llm/llm-pi-ai/tests/sdk-options.spec.ts` | ☑ |
| AC-6 | `packages/llm/llm-pi-ai/tests/egress.spec.ts` | ☑ |
| AC-7 | `packages/llm/llm-limit-resume/tests/schedule.spec.ts` | ☑ |
| AC-8 | `packages/llm/llm-limit-resume/tests/cancel.spec.ts`, `packages/client/ui-llm-limits/tests/turn-error-actions.client.spec.tsx` (Cancel), `apps/web/tests/limit-resume.e2e.ts` (Web snapshot `limit-resume`) | ☑ |
| AC-9 | `packages/llm/llm-limit-resume/tests/delivery.spec.ts` | ☑ |
| AC-10 | `packages/llm/llm-limit-resume/tests/schedule.spec.ts` | ☑ |
| AC-11 | `packages/llm/llm-limit-resume/tests/schedule.spec.ts`, `packages/client/ui-llm-limits/tests/turn-error-actions.client.spec.tsx`, `apps/web/tests/limit-resume.e2e.ts` (`ask` click) | ☑ |
| AC-12 | `packages/llm/llm-limit-resume/tests/schedule.spec.ts` | ☑ |
| AC-13 | `packages/llm/llm-limit-resume/tests/cancel.spec.ts` | ☑ |

Checks for every step: `pnpm run typecheck`, `pnpm run lint`, `pnpm run duplication`, the focused `pnpm run test -- <package>/tests`, `pnpm run test:coverage`, and `pnpm run doc-sync`. Client steps add `pnpm run test:gui`, `SQUID_SNAPSHOT=replay pnpm run test:web`, `pnpm run verify-client-ui-i18n`, and `pnpm run gen-client-catalog`. The new package adds `pnpm run build`, `pnpm run hygiene`, `pnpm run gen-cordis-catalog`, and `pnpm run gen-config-catalog`. The new events add `pnpm run gen-persistence-catalog`, `pnpm --silent run verify-persistence-changes --json`, the `snapshots/sdk/` expected outputs, and the Python SDK expected outputs under `scripts/snapshots/python-sdk-single-exe/`. End to end, pi-ai runs against `squid-llm-mock-server` answering 429 with headers, and `pnpm run test:e2e` runs when a provider key is available.
