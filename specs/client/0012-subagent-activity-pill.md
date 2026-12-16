# 0012 — Subagent activity pill

| Field | Value |
| --- | --- |
| Status | approved (owner, 2026-12-16) |
| Area | client |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | `ui-subagent`, `ui-session` status |

## Problem

When a Session runs subagents, the user sees only a count in the sidebar status. They cannot tell which subagents run, on which model, or jump to one.

## Goals

- A compact pill in the Conversation header listing running subagents, with model and effort, and a way to open each.

## Non-goals

- Controlling subagents (stop, retry) from the pill.

## User-visible behavior

- While subagents run, the header shows `[⠋ 3 agents]`. Hovering lists each with its name, model and effort; clicking one opens its conversation.
- The pill disappears when no subagent runs.

## Acceptance criteria

- **AC-1** — Given running direct subagents, then the pill shows their count with the shared spinner, and nothing renders when none run.
- **AC-2** — Given the pill's popover, then each running subagent shows its name, model and effort, and opening one navigates to its address.
- **AC-3** — Given assistive technology, then the pill is a button named with the count and the popover is a labelled list.

## Contracts

- Reads the subagent catalog already loaded by `ui-subagent`; registers into an existing Conversation header slot.

## Design

Derived from the projection the sidebar already uses for `runningSubagentCount`.

## Risks and mitigations

- **Header crowding on narrow windows.** Below 768px the pill shows only the spinner and count.

## Rollout

Ships as the default after approval.

## Implementation plan

1. Pill and popover.
2. Navigation.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-subagent/tests/activity-pill.client.spec.tsx` | ☑ |
| AC-2 | `packages/client/ui-subagent/tests/activity-pill.client.spec.tsx` | ☑ |
| AC-3 | `packages/client/ui-subagent/tests/activity-pill.client.spec.tsx` | ☑ |
