/** Completion notifications from Session status transitions (specs/client/0009). */
import { afterEach, describe, expect, vi } from 'vitest'
import { it as plainIt } from 'vitest'
import { ok } from '@squidharness/squid-remote-mock'
import { createClientTest, webApp } from '@squidharness/squid-client-test-runtime/src/assembly/index.ts'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import { SESSION_FORMAT_VERSION, type SessionId } from '@squidharness/squid-session/types'
import type { SessionFollowFrame } from '@squidharness/squid-api-session-controller/types'
import {
  COMPLETION_COALESCE_MS, CompletionWatcher, completionTransitions, unseenCompletionCount,
  type CompletionNotification, type CompletionWatchOptions,
} from '../src/client/completion-notifications.ts'
import type {
  SessionPendingInteraction, SessionPendingInteractionBase, SessionStatus, SessionStatusSnapshot,
} from '../src/client/index.ts'

const clientIt = createClientTest({ roster: webApp.closure(['@squidharness/squid-client-ui-session']) })

afterEach(() => { vi.useRealTimers() })

const A = 'session-a' as SessionId
const B = 'session-b' as SessionId
const C = 'session-c' as SessionId

const running: SessionStatus = { running: true, pendingInteraction: undefined, completionUnread: false }
const idle: SessionStatus = { running: false, pendingInteraction: undefined, completionUnread: false }
const unseen: SessionStatus = { running: false, pendingInteraction: undefined, completionUnread: true }
// The watcher reads only presence; a base record stands in for the augmented approval class.
const approvalBase: SessionPendingInteractionBase = { key: 'approval-1', kind: 'approval', sessionId: A }
const approval = approvalBase as SessionPendingInteraction
const waiting: SessionStatus = { running: true, pendingInteraction: approval, completionUnread: false }

const snapshot = (entries: Readonly<Record<string, SessionStatus>>): SessionStatusSnapshot =>
  new Map(Object.entries(entries).map(([id, status]) => [id as SessionId, status]))

interface Bench {
  readonly status: ReturnType<typeof createSnapshotStore<SessionStatusSnapshot>>
  readonly shown: CompletionNotification[]
  readonly activated: SessionId[]
  readonly badges: number[]
  readonly policy: { enabled: boolean; focused: boolean; sound: boolean; silenced: Set<SessionId> }
  readonly watcher: CompletionWatcher
}

function bench(
  initial: SessionStatusSnapshot = snapshot({ [A]: running, [B]: running, [C]: running }),
  extra: Partial<CompletionWatchOptions> = {},
): Bench {
  const status = createSnapshotStore<SessionStatusSnapshot>(initial, { flush: 'sync' })
  const shown: CompletionNotification[] = []
  const activated: SessionId[] = []
  const badges: number[] = []
  const policy = { enabled: true, focused: false, sound: false, silenced: new Set<SessionId>() }
  const titles: Record<string, string> = { [A]: 'Refactor parser', [B]: 'Write docs', [C]: 'Fix CI' }
  const watcher = new CompletionWatcher(status, {
    enabled: () => policy.enabled,
    sound: () => policy.sound,
    windowFocused: () => policy.focused,
    silenced: sessionId => policy.silenced.has(sessionId),
    title: sessionId => titles[sessionId] ?? sessionId,
    labels: () => ({ finished: 'Finished', waiting: 'Waiting for you', many: (count, state) => `${String(count)} Sessions ${state}` }),
    show: (notification) => { shown.push(notification) },
    activate: (sessionId) => { activated.push(sessionId) },
    badge: (count) => { badges.push(count) },
    ...extra,
  })
  return { status, shown, activated, badges, policy, watcher }
}

describe('completion transitions', () => {
  plainIt('reports running → idle as finished and running → waiting as waiting, nothing else', () => {
    expect(completionTransitions(
      snapshot({ [A]: running, [B]: running, [C]: idle }),
      snapshot({ [A]: idle, [B]: waiting, [C]: running, ['new' as SessionId]: idle }),
    )).toEqual([{ sessionId: A, state: 'finished' }, { sessionId: B, state: 'waiting' }])
    expect(completionTransitions(snapshot({ [A]: waiting }), snapshot({ [A]: idle }))).toEqual([])
    expect(completionTransitions(snapshot({ [A]: running }), snapshot({}))).toEqual([])
  })

  plainIt('counts finished-unseen Sessions for the badge', () => {
    expect(unseenCompletionCount(snapshot({ [A]: unseen, [B]: idle, [C]: unseen }))).toBe(2)
  })
})

describe('completion watcher', () => {
  plainIt('AC-1 shows exactly one notification for a transition while the window is unfocused', () => {
    vi.useFakeTimers()
    const b = bench()
    b.status.set(snapshot({ [A]: idle, [B]: running, [C]: running }))
    b.status.set(snapshot({ [A]: idle, [B]: running, [C]: running }))
    expect(b.shown).toEqual([])
    vi.advanceTimersByTime(COMPLETION_COALESCE_MS)
    expect(b.shown).toHaveLength(1)
    expect(b.shown[0]).toMatchObject({ title: 'Refactor parser', body: 'Finished', sessionIds: [A], state: 'finished', sound: false })
    vi.advanceTimersByTime(COMPLETION_COALESCE_MS * 3)
    expect(b.shown).toHaveLength(1)

    b.policy.sound = true
    b.status.set(snapshot({ [A]: idle, [B]: waiting, [C]: running }))
    vi.advanceTimersByTime(COMPLETION_COALESCE_MS)
    expect(b.shown[1]).toMatchObject({ title: 'Write docs', body: 'Waiting for you', state: 'waiting', sound: true })
    b.watcher.dispose()
  })

  plainIt('AC-1 debounces a quick idle → running flip and coalesces parallel Sessions', () => {
    vi.useFakeTimers()
    const b = bench()
    b.status.set(snapshot({ [A]: idle, [B]: running, [C]: running }))
    b.status.set(snapshot({ [A]: running, [B]: running, [C]: running }))
    vi.advanceTimersByTime(COMPLETION_COALESCE_MS)
    expect(b.shown).toEqual([])

    b.status.set(snapshot({ [A]: idle, [B]: running, [C]: running }))
    b.status.set(snapshot({ [A]: idle, [B]: idle, [C]: running }))
    b.status.set(snapshot({ [A]: idle, [B]: idle, [C]: idle }))
    vi.advanceTimersByTime(COMPLETION_COALESCE_MS)
    expect(b.shown).toHaveLength(1)
    expect(b.shown[0]).toMatchObject({ title: '3 Sessions finished', body: 'Refactor parser, Write docs, Fix CI', sessionIds: [A, B, C] })

    b.status.set(snapshot({ [A]: running, [B]: running, [C]: idle }))
    b.status.set(snapshot({ [A]: waiting, [B]: waiting, [C]: idle }))
    vi.advanceTimersByTime(COMPLETION_COALESCE_MS)
    expect(b.shown[1]).toMatchObject({ title: '2 Sessions waiting', state: 'waiting' })
  })

  plainIt('AC-2 shows nothing while the window is focused, the setting is off or the Session is silenced', () => {
    vi.useFakeTimers()
    const observed: string[] = []
    const b = bench(undefined, { observed: (transition) => { observed.push(`${transition.sessionId}:${transition.state}`) } })
    b.policy.focused = true
    b.status.set(snapshot({ [A]: idle, [B]: running, [C]: running }))
    b.policy.focused = false
    b.policy.enabled = false
    b.status.set(snapshot({ [A]: idle, [B]: idle, [C]: running }))
    b.policy.enabled = true
    b.policy.silenced.add(C)
    b.status.set(snapshot({ [A]: idle, [B]: idle, [C]: idle }))
    vi.advanceTimersByTime(COMPLETION_COALESCE_MS)
    expect(b.shown).toEqual([])
    expect(observed).toEqual([`${A}:finished`, `${B}:finished`])

    // A window focused, a setting turned off or a Workspace muted during the
    // coalescing window also drops the pending notification.
    b.status.set(snapshot({ [A]: running, [B]: running, [C]: idle }))
    b.status.set(snapshot({ [A]: idle, [B]: running, [C]: idle }))
    b.policy.focused = true
    vi.advanceTimersByTime(COMPLETION_COALESCE_MS)
    b.policy.focused = false
    b.status.set(snapshot({ [A]: running, [B]: running, [C]: idle }))
    b.status.set(snapshot({ [A]: idle, [B]: running, [C]: idle }))
    b.policy.silenced.add(A)
    vi.advanceTimersByTime(COMPLETION_COALESCE_MS)
    expect(b.shown).toEqual([])
    b.watcher.dispose()
  })

  plainIt('AC-3 opens the notified Session when the notification is activated', () => {
    vi.useFakeTimers()
    const b = bench()
    b.status.set(snapshot({ [A]: running, [B]: idle, [C]: running }))
    vi.advanceTimersByTime(COMPLETION_COALESCE_MS)
    b.shown[0]?.activate()
    expect(b.activated).toEqual([B])
    b.status.set(snapshot({ [A]: idle, [B]: idle, [C]: idle }))
    vi.advanceTimersByTime(COMPLETION_COALESCE_MS)
    b.shown[1]?.activate()
    expect(b.activated).toEqual([B, A])
  })

  plainIt('AC-5 composes text from the Session title and state only and sends nothing off the machine', () => {
    vi.useFakeTimers()
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    try {
      const b = bench()
      b.status.set(snapshot({ [A]: idle, [B]: running, [C]: running }))
      vi.advanceTimersByTime(COMPLETION_COALESCE_MS)
      const [notification] = b.shown
      expect(Object.keys(notification ?? {}).sort()).toEqual(['activate', 'body', 'sessionIds', 'sound', 'state', 'title'])
      expect([notification?.title, notification?.body]).toEqual(['Refactor parser', 'Finished'])
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  plainIt('AC-4 reports the finished-unseen count to the badge as it changes', () => {
    const b = bench(snapshot({ [A]: unseen, [B]: running }))
    b.status.set(snapshot({ [A]: unseen, [B]: unseen }))
    b.status.set(snapshot({ [A]: unseen, [B]: unseen }))
    b.status.set(snapshot({ [A]: idle, [B]: idle }))
    expect(b.badges).toEqual([1, 2, 0])
    b.watcher.dispose()
    b.status.set(snapshot({ [A]: unseen }))
    expect(b.badges).toEqual([1, 2, 0])
  })

  plainIt('stops a pending notification on dispose', () => {
    vi.useFakeTimers()
    const b = bench(undefined, { badge: undefined, coalesceMs: 10 })
    b.status.set(snapshot({ [A]: idle, [B]: running, [C]: running }))
    b.watcher.dispose()
    vi.advanceTimersByTime(100)
    expect(b.shown).toEqual([])
  })
})

const parentId = 'notify-parent' as SessionId
const otherId = 'notify-other' as SessionId

clientIt('AC-1 watches the live status source and a split-view Session finishing on screen is not unseen', async ({ mock, start }) => {
  mock.remote.session.list.mockResolvedValue(ok({ items: [
    { sessionId: parentId, updatedAt: 1, running: true, blank: false, agentAvailable: true },
    { sessionId: otherId, updatedAt: 1, running: true, blank: false, agentAvailable: true },
  ] }))
  mock.stream('session/follow', (_request, stream) => {
    stream.push({
      type: 'snapshot',
      header: { version: SESSION_FORMAT_VERSION, id: otherId, createdAt: 1, isSeeded: false },
      cursor: -1, records: [], hasMore: false,
      projections: { asOfSeq: -1, values: {} }, assistantStream: { revision: 0 },
    } satisfies SessionFollowFrame)
  })
  const client = await start()
  const sessions = client.ctx.sessions
  await sessions.refresh()
  await client.flush()
  const transitions: string[] = []
  const badges: number[] = []
  const stop = client.ctx.uiSession.watchCompletions({
    enabled: () => true,
    sound: () => false,
    windowFocused: () => true,
    silenced: () => false,
    title: sessionId => sessionId,
    labels: () => ({ finished: 'Finished', waiting: 'Waiting', many: count => String(count) }),
    show: () => {},
    activate: () => {},
    observed: (transition) => { transitions.push(`${transition.sessionId}:${transition.state}`) },
    badge: (count) => { badges.push(count) },
  })
  using reference = sessions.retain(otherId, { source: 'splitView' })
  await reference.ready
  mock.streams.push('$events', { type: 'emit', event: 'api-session/status', args: [parentId, false] })
  mock.streams.push('$events', { type: 'emit', event: 'api-session/status', args: [otherId, false] })
  await mock.streams.drained('$events')
  await client.flush()
  expect(transitions).toEqual([`${parentId}:finished`, `${otherId}:finished`])
  const status = client.ctx.uiSession.sessionStatus.getSnapshot()
  expect(status.get(parentId)?.completionUnread).toBe(true)
  expect(status.get(otherId)?.completionUnread).toBe(false)
  expect(badges).toEqual([0, 1])
  stop()
})
