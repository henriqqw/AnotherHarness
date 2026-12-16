# Agent Note: Honest rate-limit awareness and resume at reset

Status: implemented

English | [中文](2026-12-14-honest-rate-limit-awareness.zh.md)

## Problem

A provider that refuses a request for a rate limit or quota often says when the limit resets, yet the Chat showed only a red failure row: raw provider text for `RATE_LIMIT`, no reset time, and a frame-wide toast for `QUOTA` and `ACCOUNT_QUOTA` only. `squid-llm-retry` waits out a short provider delay; a longer one ends the turn with the delay in `LlmFailure.providerRetryAfterMs`, which no client read. The pi-ai adapter never filled `status`, `providerRetryAfterMs`, or `requestId`, because pi-ai flattens provider errors to a message string and its SDK-based APIs call `onResponse` only after a successful response, although the [bounded request recovery decision](../architecture/2026-06-21-bounded-llm-request-recovery.md) asks adapters to extract those facts. The user had to guess when to retry and come back to type "continue".

## Decision

[Spec llm/0001](../../../../specs/llm/0001-honest-rate-limit-awareness.md) owns the acceptance criteria; this note records the shape that shipped.

### Provider facts

`parseProviderHeaders` in [`squid-llm`](../../../../packages/llm/llm/README.md) reads `retry-after-ms`, then `retry-after` as delta-seconds or an HTTP-date, keeps only a positive finite delay, and returns the first request-id header. The DeepSeek transport and the pi-ai adapter share it. For the pi-ai 1.0.2 APIs that hand `options.fetch` to their HTTP client, [`squid-llm-pi-ai`](../../../../packages/llm/llm-pi-ai/README.md) passes a per-request observing `fetch`. It calls `globalThis.fetch` at call time, so the dispatcher that `squid-http-proxy` installs still routes the request; it returns the `Response` untouched and records the status, delay, and request id of the latest failed response. `mapStopReason` merges those facts and picks the code from the recorded status in the DeepSeek transport's order. APIs outside the allowlist get no `fetch` and behave as before.

### Display

`TurnErrorNode.resetAt` is the `turn/end` time plus `providerRetryAfterMs` on the Host clock, for `RATE_LIMIT`, `QUOTA`, and `ACCOUNT_QUOTA` failures with a positive finite delay. The failure row and the frame-wide notice in [`ui-chat`](../../../../packages/client/ui-chat/README.md) format it to the minute in the `<html lang>` locale, with the date when it falls on another local day. `RATE_LIMIT` gets localized copy and joins the live-only notice; `ui-settings-account` still claims only `ACCOUNT_QUOTA`. No display path needs a new event, because `turn/end` already holds both inputs.

### Resume at reset

[`squid-llm-limit-resume`](../../../../packages/llm/llm-limit-resume/README.md) is a Host plugin that the `web-app` bundle mounts after `schedule`. Its mode is `off`, `ask` (the default), or `auto`. One eligibility rule, exported from the browser-safe `./client` subpath, serves the plugin, its `llmLimitResume` Remote, and the client: the Session is top level, the failed turn is its latest, the code is in `codes`, the provider reported a delay no longer than `maxDelayMs`, and no resume is pending. A pending resume is reported before the mode is checked, so it stays visible and cancellable in every mode.

Each resume is a `schedule` task carrying the configured title and prompt, so it survives a Host restart, appears on the Automation tasks page, and takes part in archive admission. The plugin logs `llm/limit-resume-scheduled`, with `trigger: 'ask' | 'auto'`, and `llm/limit-resume-cancelled`, with reason `user-message`, `user-cancel`, `archived`, or `task-missing`, as ordinary Session events, and folds them into the `llmLimitResume` session projection. It runs every operation for one Session in FIFO order from its own continuation, never inside a `session/event` dispatch, because `Session.append` rejects a reentrant append. `auto` schedules a turn at most once and stops after `maxConsecutiveResumes` uncancelled resumes since the latest user message.

[`squid-client-ui-llm-limits`](../../../../packages/client/ui-llm-limits/README.md) holds the client half: a mode card on `settings.models.footer` and a `conversation.chat.turn-error-actions` entry, both registered only while the Host serves the `llm-limit-resume` namespace. The entry applies the same rule to the projection view. In `auto` it waits two seconds for the Host's own schedule before it offers the click, because the Host schedules nothing for a failure it saw before a restart or before the switch to `auto`. `ui-chat` passes the row's time formatter as the `formatTime` owner prop, so the action and the row show the same time.

## Alternatives considered

**A failure-time event carrying the reset time.** `turn/end` already holds the event time and the delay; a second event would duplicate both.

**pi-ai `onResponse`.** Its SDK-based APIs call it only after a successful response, so it never sees the 429. The observing `fetch` handles every allowlisted API the same way.

**Parsing delays from the pi-ai error text.** The text carries no response headers.

**A timer owned by the plugin.** It would be lost on Host restart, invisible on the Automation tasks page, and outside archive admission, all of which `schedule` already provides.

**`ignorable` plugin records.** Only `packages/experimental/` may write them, and migrations retain them only on a best-effort basis. The feature ships in `web-app`, so its events are ordinary members recorded as a same-version change.

**Importing `ui-chat`'s formatter into `ui-llm-limits`.** The client bundle purity gate rejects runtime imports between client feature packages; the owner prop keeps one formatter.

**A client that never offers the click in `auto`.** After a Host restart, or a switch to `auto` after the failure, the row would offer nothing. The grace period accepts a brief extra button on a slow Host, whose click returns the pending resume instead of scheduling a second one.

## Consequences

The user sees when a limit resets and can resume without watching the clock, and a pi-ai failure carries the same facts on `turn/end` that a DeepSeek failure carries, in every profile. A resume sends a model request while the user may be away; it is user-caused because the default is `ask` and `auto` is opt-in, and [privacy](../../../../docs/privacy.md) states it under model requests. A build older than this change refuses a Session that contains the new events, which are written only when a resume is scheduled or cancelled. A resume needs a provider-reported delay, so a quota error without a reset header offers none. Delivery is at least once, so the default prompt is safe to repeat. Spec llm/0002 adds its own section to the same `ui-llm-limits` card.

## Testing

Each acceptance criterion has a test whose name carries its id. `provider-headers.spec.ts`, `limit-facts.spec.ts` (pi-ai against `squid-llm-mock-server` answering 429), `sdk-options.spec.ts`, and `egress.spec.ts` cover the provider facts. The `ui-chat` and `ui-settings-account` client specs cover the display and the notice. `schedule.spec.ts`, `cancel.spec.ts`, and `delivery.spec.ts` in `llm-limit-resume`, with the `ui-llm-limits` client specs, cover scheduling, cancellation, delivery through the real schedule runtime, and the failure-row action. The Web snapshots `rate-limit-reset` and `limit-resume` render the failure row from hand-authored Sessions in the shipped composition; the second clicks the resume button and then Cancel, and checks the schedule task and both events. The session snapshot `limit-resume-auto` from the plan is deferred: only `web-app` mounts `schedule`, so `delivery.spec.ts` covers automatic delivery.
