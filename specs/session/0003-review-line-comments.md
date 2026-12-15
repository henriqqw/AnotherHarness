# 0003 — Line comments in review

| Field | Value |
| --- | --- |
| Status | draft |
| Area | session |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | `ui-deliverables` ReviewTab, AGENTS.md rule "model-visible ⟺ logged" |

## Problem

When the agent changes files, the user reviews the diff and then has to describe each problem in prose in the composer ("in foo.ts around line 40…"). The context the diff already shows is lost.

## Goals

- Comment on a line or a range in the review diff.
- Send all pending comments to the agent as one feedback message with file and line anchors.

## Non-goals

- Threaded discussions or resolving comments.
- Comments on files the agent did not change.

## User-visible behavior

- Hovering a diff line shows `+`; clicking opens an inline comment box. Shift-click extends to a range.
- Pending comments show a count on the review tab. Mod+Enter, or "Send N comments", sends them.
- The sent message appears in the transcript as a user message listing each comment with its file and lines, and the comments clear.

## Acceptance criteria

- **AC-1** — Given a diff line, when the user adds a comment, then it is kept as pending with its file, side and line range.
- **AC-2** — Given pending comments, when the user sends them, then one user message is appended to the Session log containing every comment with its anchor, and the model sees exactly that logged message.
- **AC-3** — Given a running turn, then sending queues the feedback as a steer instead of starting a new turn.
- **AC-4** — Given a reload before sending, then pending comments survive in the browser for that Session.

## Contracts

- A structured user content block `review-comment` in the Session log (new event payload, logged before the model sees it).
- `ui-deliverables` ReviewTab gains a comment layer; the composer gains a "send review" entry.

## Design

Comments are drafts in the browser until sent. Sending goes through the normal user-message path so the log stays the single source of what the model saw.

## Risks and mitigations

- **Diff moves while commenting.** Anchors record the diff revision; a stale anchor shows a warning and keeps the quoted line text.

## Rollout

Ships as the default after approval.

## Implementation plan

1. Log payload and model rendering.
2. Comment layer in ReviewTab.
3. Send and steer path.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-deliverables/tests/review-comments.client.spec.tsx` | ☐ |
| AC-2 | `packages/session/tests/review-comment-event.spec.ts` | ☐ |
| AC-3 | `packages/client/ui-deliverables/tests/review-comments.client.spec.tsx` | ☐ |
| AC-4 | `packages/client/ui-deliverables/tests/review-comments.client.spec.tsx` | ☐ |
