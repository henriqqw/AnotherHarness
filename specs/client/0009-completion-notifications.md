# 0009 — Completion notifications

| Field | Value |
| --- | --- |
| Status | approved (owner, 2026-12-16) |
| Area | client |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [privacy/0002 user data privacy by default](../privacy/0002-user-data-privacy-by-default.md), `ui-session` status |

## Problem

A user who starts a long turn and switches windows does not know when it finishes or when it waits for an approval. They come back too early or too late.

## Goals

- A system notification when a Session finishes, or starts waiting for the user, while the app is not focused.
- An optional sound.
- Mute per Workspace and a global switch.
- An unread badge on the app icon on Desktop.

## Non-goals

- Push notifications to other devices or any network delivery.
- Notifications while the app window is focused (the tab and sidebar glyphs cover that).

## User-visible behavior

- When the window is not focused and a Session goes from running to idle or to waiting, the system shows a notification with the Session title and "Finished" or "Waiting for you". Clicking it focuses the app and opens the Session.
- Settings → General gains "Notify when a Session finishes", "Play a sound" and per-Workspace mute in the Workspace menu.
- On Desktop the app icon badge shows the number of finished-unseen Sessions.
- On Web the browser asks for notification permission the first time the user turns the setting on; denial leaves the setting off.

## Acceptance criteria

- **AC-1** — Given an unfocused window, when a Session goes from running to idle or waiting, then exactly one notification is shown for that transition.
- **AC-2** — Given a focused window, a muted Workspace or the setting off, then no notification is shown.
- **AC-3** — Given a notification, when the user clicks it, then the app focuses and opens that Session.
- **AC-4** — Given finished-unseen Sessions on Desktop, then the badge count equals their number and clears as they are seen.
- **AC-5** — Given the feature, then nothing is sent off the machine and the notification text contains only the Session title and state.

## Contracts

- Reads `useSessionStatus` transitions; no new Host state.
- Desktop: a preload bridge for the native notification and badge (`app.setBadgeCount`).
- New settings keys in the client settings store; mute list in the Workspace view store.

## Design

A client-side watcher compares consecutive status snapshots and emits one event per transition, debounced per Session so a quick idle→running flip does not notify twice.

## Risks and mitigations

- **Notification spam from many parallel Sessions.** Coalesce transitions within 2 seconds into one "3 Sessions finished" notification.

## Rollout

Off by default; the first finished turn shows an inline hint offering to turn it on.

## Implementation plan

1. Transition watcher with tests.
2. Web notifications and settings.
3. Desktop bridge and badge.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-session/tests/completion-notifications.client.spec.ts`, `packages/client/ui-workspace/tests/notifications.client.spec.tsx` | ☑ |
| AC-2 | `packages/client/ui-session/tests/completion-notifications.client.spec.ts`, `packages/client/ui-workspace/tests/notifications.client.spec.tsx`, `packages/client/ui-workspace/tests/workspace-browser.client.spec.tsx` | ☑ |
| AC-3 | `packages/client/ui-session/tests/completion-notifications.client.spec.ts`, `packages/client/ui-workspace/tests/notifications.client.spec.tsx`, `apps/desktop/tests/badge.spec.ts` | ☑ |
| AC-4 | `apps/desktop/tests/badge.spec.ts`, `packages/client/ui-session/tests/completion-notifications.client.spec.ts`, `packages/client/ui-workspace/tests/notifications.client.spec.tsx` | ☑ |
| AC-5 | `packages/client/ui-session/tests/completion-notifications.client.spec.ts` | ☑ |

Implementation notes: the watcher lives in `ui-session` (`ctx.uiSession.watchCompletions`) and reads the live `sessionStatus` source that backs `useSessionStatus`. The two preferences and the one-time hint flag are kept in browser storage (`squid.notifications.v1`, owned by `ui-workspace`) because the General settings rows apply them locally; nothing is written to the Host. The Workspace mute list is `mutedWorkspaces` in the Workspace view store. Subagent child Sessions never notify; their parent reports the work. On Windows `app.setBadgeCount` has no visible effect, so the badge shows on macOS and Linux only.
