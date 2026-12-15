# 0004 — Prompt fan-out

| Field | Value |
| --- | --- |
| Status | draft |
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

## Design

The fan-out is a client orchestration over existing Host operations; the group id lets the compare view find its members after a reload.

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
| AC-1 | `packages/client/ui-conversation/tests/fan-out.client.spec.tsx` | ☐ |
| AC-2 | `packages/client/ui-conversation/tests/fan-out.client.spec.tsx` | ☐ |
| AC-3 | `packages/client/ui-conversation/tests/fan-out.client.spec.tsx` | ☐ |
| AC-4 | `packages/client/ui-conversation/tests/fan-out.client.spec.tsx` | ☐ |
