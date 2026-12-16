# 0003 — Line comments in review

| Field | Value |
| --- | --- |
| Status | approved (owner, 2026-12-16) |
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

Implemented contract (2026-12-16): the review is sent as one ordinary text `user/message` through `session.prompt`, so no new event payload, content block or Session format change exists. The text lists each comment as `<path>:L<start>[-L<end>] (before|after)`, the quoted lines, the comment, and `[the diff changed since this comment]` for a stale anchor. The logged message is the exact model input, which AC-2 requires; a structured block would add a persistence type and SDK projections without changing what the model sees. The "send review" entry lives in the review tab (a pending-comments strip with "Send N comments" and Mod+Enter), not in the composer. Pending comments are kept in browser storage under `squid.review.comments.v1`; nothing leaves the machine until the user sends them.

## Design

Comments are drafts in the browser until sent. Sending goes through the normal user-message path so the log stays the single source of what the model saw.

Each review tab (one turn's changes) holds and sends its own comments. A comment is anchored to one side: deleted lines and the left split column are the turn-start side (`before`), added and context lines and the right column the turn-end side (`after`). The anchor records a fingerprint of the file's comparison; when the comparison shown later differs, the card says so and shows the quoted text. The pending count shows in the review panel's comment strip; the tab title API takes no live count.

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
| AC-1 | `packages/client/ui-deliverables/tests/review-comments.client.spec.tsx` (line range, side, stale anchor) | ☑ |
| AC-2 | `packages/client/ui-deliverables/tests/review-comment-event.host.spec.ts` (logged `user/message` equals the model request), `packages/client/ui-deliverables/tests/review-comments.client.spec.tsx` (message text), `packages/client/ui-deliverables/tests/deliverables.client.spec.tsx` (send wiring); `packages/session/tests/` is not a package, so the test lives with the code | ☑ |
| AC-3 | `packages/client/ui-deliverables/tests/review-comments.client.spec.tsx` (steer while running, Mod+Enter), `packages/client/ui-deliverables/tests/review-comment-event.host.spec.ts` (one turn, steered step) | ☑ |
| AC-4 | `packages/client/ui-deliverables/tests/review-comments.client.spec.tsx` | ☑ |
