# 0004 — Prompt fan-out

| Field | Value |
| --- | --- |
| Status | approved (owner, 2026-12-16) |
| Area | session |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [llm/0002 user-configured model fallback](../llm/0002-user-configured-model-fallback.md), `session.fork` |

## Problem

To compare how different models handle the same task, a user copies the prompt into several new Sessions by hand and switches the model in each.

## Goals

- Send one prompt to N models at once, each in its own Session, and compare the results.

## Non-goals

- Automatic judging or merging of the answers.
- Running fan-outs on a schedule.

## User-visible behavior

- The composer's send menu gains "Send to several models…": the user picks 2–4 configured models. Each gets a new Session in the same Workspace (forked from the current point when the conversation is not blank), opened as tabs.
- A compare view shows the final replies side by side with model name, duration and token usage.

## Acceptance criteria

- **AC-1** — Given N chosen models, when the user sends, then N Sessions are created, each with the same prompt and its own model, and each logs that model choice.
- **AC-2** — Given a non-blank conversation, then each fan-out Session forks from the last completed turn.
- **AC-3** — Given finished fan-out Sessions, then the compare view lists each final reply with model, duration and usage.
- **AC-4** — Given a failure in one Session, then the others continue and the compare view marks the failed one.

## Contracts

- Uses `session.fork` and Session creation with a model override; a fan-out group id recorded in each Session's metadata event.

Implemented contract (2026-12-16): each member is created (`session.create` in the source's Workspace) or forked (`session.fork` without `atSeq`, so the Host cuts at the latest completed turn), then `session.selectModel` installs its model, which the Host logs as `model/selection`, then the prompt goes through the ordinary `session.prompt`. The group record (`{ id, sourceId, prompt, createdAt, forked, members }`) is kept in browser storage under `squid.fanout.groups.v1` (the 20 latest groups) instead of a Session metadata event: no Session has a metadata event that carries client fields, and adding one would be a new persisted type and Host operation for data the model never sees. The compare view therefore finds its members after a reload in the same browser, not from another browser or device. No Host, Session-log or wire change.

## Design

The fan-out is a client orchestration over existing Host operations; the group id lets the compare view find its members after a reload.

The composer has no send menu, so the entry is a `⇶` control in the composer tool row ("Send to several models…") that opens the picker; it needs a plain, non-command draft without attachments. Members are set up concurrently and independently and open as tabs in picker order. Every Session of a group, the source included, shows a `⇶ fan-out n/N · compare` strip under its composer that opens the compare view. The compare view keeps the members open while it shows and reads each member's fan-out turn from its loaded events: the turn whose user message is the prompt, its last text reply, the time from `turn/start` to `turn/end`, and input and output tokens summed over the turn's `assistant/message` usage. A member whose setup failed, or whose turn ended without completing, is marked failed with its reason.

## Risks and mitigations

- **Cost surprise.** The picker shows the number of runs before sending.

## Rollout

Ships as the default after approval.

## Implementation plan

1. Group metadata and creation.
2. Picker in the composer.
3. Compare view.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-conversation/tests/fan-out.client.spec.tsx` (orchestration, `selectModel` call, picker) | ☑ |
| AC-2 | `packages/client/ui-conversation/tests/fan-out.client.spec.tsx` (fork without boundary) | ☑ |
| AC-3 | `packages/client/ui-conversation/tests/fan-out.client.spec.tsx` (result reading, compare view) | ☑ |
| AC-4 | `packages/client/ui-conversation/tests/fan-out.client.spec.tsx` (isolated failures, failed turn, compare marking) | ☑ |
