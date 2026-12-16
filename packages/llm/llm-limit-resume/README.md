---
description: "Resume a conversation at the time a provider says its rate limit or quota resets: choose the off, ask, or auto mode, set the delay cap and the consecutive-resume cap, or debug a resume that did not schedule, deliver, or cancel."
kind: "package-reference"
---

# @squidharness/squid-llm-limit-resume

English | [中文](README.zh.md)

## Summary

Resume a conversation at the time a provider says its rate limit or quota resets, instead of watching the clock and retrying by hand. In `ask` mode (the default) the failure row offers one click; `auto` schedules the resume without one, up to a cap between user messages; `off` never schedules. Each resume is a Host schedule task, so it survives a restart and appears on the Automation tasks page. The provider must report the reset delay, and subagent Sessions never receive a resume.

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

The shipped Web composition mounts the service after the schedule; [`@squidharness/squid-client-ui-llm-limits`](../../client/ui-llm-limits/README.md) supplies the mode control in the model settings and the buttons on the failure row.

### When to choose it

Choose it when a provider reports when its limit resets: a failure whose code is in `codes` and whose `providerRetryAfterMs` is positive and finite. The pi-ai observing `fetch` and the DeepSeek transport read that delay from the provider's response headers ([failure facts](../llm/README.md)). A failure without the delay offers no resume, and the user retries by hand. The service needs the `sessions`, `sessionProjections`, `schedule`, and `sessionController` services, so it runs only in a Host composition with the Session controller and the schedule.

### Minimal configuration

```yaml
- id: llm-limit-resume
  name: '@squidharness/squid-llm-limit-resume'
```

| Field | Default | Meaning |
|---|---|---|
| `mode` | `ask` | `ask` offers a button on the failure row, `auto` schedules without a click, `off` never schedules |
| `codes` | `RATE_LIMIT`, `QUOTA`, `ACCOUNT_QUOTA` | Failure codes that may receive a resume; non-empty, without a repeated or empty code |
| `resumePrompt` | the prompt under [Model Experience](#model-experience) | Message delivered at the reset time; not blank, and safe to deliver twice |
| `resumeTitle` | `Resume after provider limit` | Task name on the Automation tasks page; not blank, at most 120 characters |
| `maxConsecutiveResumes` | `3` | Uncancelled resumes since the latest user message after which `auto` stops; an integer of at least 1 |
| `maxDelayMs` | `86400000` (24 hours) | Longest provider delay that may receive a resume; a safe integer of at least 1 |

Every field takes effect at the next decision without a remount. The service turns off the automatic settings page, since the client package renders the mode control. The generated [configuration catalog](../../../docs/config-catalog.md#squidharnesssquid-llm-limit-resume) is the exhaustive source for every accepted field.

### Eligibility and scheduling

A turn can receive a resume when its Session is top-level (neither `origin: 'subagent'` nor a positive `delegationDepth`), the turn is the Session's latest, the mode is not `off`, the failure code is in `codes`, and the provider delay is known and at most `maxDelayMs`. The reset time is the `turn/end` time plus that delay. The same rule ships to the Client from the `./client` entry, so the row shows a button exactly when the Host would accept the click.

A click calls the `llmLimitResume` Remote method `schedule({ sessionId, turn })`. It returns `{ resumeId, at }` for the new resume, or the resume already pending for that turn; an ineligible turn rejects with `limit-resume/not-eligible` and a `reason` of `off`, `subagent`, `not-latest`, `code`, `no-reset-time`, or `too-far`, and an unknown Session rejects with the Session controller's error. In `auto` the service schedules on the `turn/end` itself, at most once per turn and until `maxConsecutiveResumes` uncancelled resumes have been logged since the latest user message; past the cap, or for a turn whose resume the user cancelled, the row offers the click instead.

The resume is a one-shot schedule task titled `resumeTitle` that delivers `resumePrompt`; a reset less than one second away is scheduled one second ahead. At that time the schedule delivers the prompt as a user-role message from the `schedule` producer, and a new turn starts. Each resume logs `llm/limit-resume-scheduled` with its `trigger`, `ask` or `auto`, and the provider failure.

### Cancellation

A pending resume ends without delivering when the user sends a message, clicks Cancel (`cancel({ sessionId, resumeId })`, which answers `{ cancelled: true }`), or archives the Session and stops its tasks; the service deletes the task, or the archive does, and logs `llm/limit-resume-cancelled` with the reason `user-message`, `user-cancel`, or `archived`. A task removed elsewhere, on the Automation tasks page or by an archive while the Session was not loaded, is logged as `task-missing` when the service observes `schedule/changed` or loads the Session, provided no later turn has started. A fork inherits the history but not the task, so an inherited pending resume becomes `task-missing` in the fork.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The Session log is the record of every decision. The `llmLimitResume` projection folds `turn/start`, `turn/end`, user messages, and the two resume events into the Host state the service reads and into the view the Client reads: the latest turn, its failure and delay, the pending resume, the turn that last received one, and the count of uncancelled resumes since the latest user message. The schedule owns the timer, the task row on the Automation tasks page, and delivery; this package never delivers a message itself.

### Ordering

Every listener and Remote call runs in a per-Session queue. A cancellation therefore never overtakes the schedule it cancels, and every append happens outside the `session/event` dispatch that triggered it. An archive enqueues its `archived` record before the schedule's own task deletion can trigger the `task-missing` check, so the reason the user caused comes first. A queued operation is skipped once its Session leaves the store, a failed one is logged as a warning, and unloading waits for the queues to drain.

### Task lookups

Whether a task is active, delivered, or gone is read from the schedule catalog, matching both the task id and the Session id. That match is what keeps a fork from adopting its parent's task, and the active status is what lets a user message cancel a resume even though `turn/start` precedes the message in the log.

### Source map

| File | Responsibility |
|---|---|
| [`src/index.ts`](src/index.ts) | Service, `Config`, the `llmLimitResume` Remote, listeners, and the per-Session queue |
| [`src/projection.ts`](src/projection.ts) | The `llmLimitResume` fold and its state and view schemas |
| [`src/rule.ts`](src/rule.ts) | The eligibility and automatic-scheduling rule shared with the Client |
| [`src/types.ts`](src/types.ts) | Browser-safe types and the event, projection, and Remote error declarations |
| [`src/client.ts`](src/client.ts) | Client entry: the shared rule and the types |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Schedule](../../schedule/schedule/README.md) — the task store, delivery, and the task catalog every resume uses.
- [LLM limits client](../../client/ui-llm-limits/README.md) — the mode control and the failure-row buttons.
- [Chat](../../client/ui-chat/README.md) — the failure row, its reset time, and the `conversation.chat.turn-error-actions` slot.
- [LLM runtime](../llm/README.md) — `LlmFailure` and the shared provider-header parser behind `providerRetryAfterMs`.
- [Honest rate-limit awareness](../../../.agents/notes/implemented/feature/2026-12-14-honest-rate-limit-awareness.md) — why resumes go through the schedule and why `ask` is the default.

-----

<a id="model-experience"></a>
## Model Experience

### Resume message at the reset time

#### What the model sees

A delivered resume is a user-role message from the `schedule` producer: the schedule's [one-shot framing](../../schedule/schedule/README.md#model-experience) followed by the task id, the occurrence time, and `resumePrompt` as the reminder prompt. A resume cancelled, or never scheduled, sends nothing. The default `resumePrompt` follows.

##### Default resume prompt

```markdown
The provider limit that stopped the previous turn has reset. Continue the task from where it stopped. Do only the work that is still unfinished; if everything is already done, say so briefly and stop.
```

#### Token effect

Each delivered resume adds the schedule's fixed framing and the prompt, and starts one model turn. `ask` delivers only after a click, `auto` delivers at most `maxConsecutiveResumes` resumes between user messages, and `off` adds nothing. The two resume events stay in the Session log and never enter a model request.

#### KV Cache effect

The resume message appends to the Session's history and preserves earlier messages, so the existing request prefix stays reusable. Scheduling and cancelling a resume change no request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These constraints come from what providers report and from the schedule's delivery guarantees.

- **A resume needs a provider-reported delay** — a failure without `providerRetryAfterMs`, such as a quota error whose response carries no reset header, offers no resume.
- **A resume can deliver twice** — the schedule delivers at least once, so a crash between the Session flush and the task write repeats the message; the default prompt asks the model to stop when nothing is left.
- **A resume survives a turn that is not a user message** — another scheduled reminder that starts a turn leaves the resume pending, and it still delivers.
- **Cancel can lose a race with delivery** — a Cancel that reads the task as active just before the schedule delivers it answers `cancelled: true` for a message that was sent.
- **The cap counts resumes, not failures** — a resume whose turn succeeded still counts toward `maxConsecutiveResumes` until the user sends a message.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
