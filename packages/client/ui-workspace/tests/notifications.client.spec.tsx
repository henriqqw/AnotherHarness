// @vitest-environment jsdom
/** Completion notifications, presentation side (specs/client/0009). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@squidharness/cordis'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import type { ISessions, SessionListState, SessionSummary } from '@squidharness/squid-api-session-controller/client'
import type { IWorkspaces, WorkspaceId, WorkspaceSnapshot } from '@squidharness/squid-api-workspace-controller/client'
import type { CompletionNotification, CompletionWatchOptions } from '@squidharness/squid-client-ui-session/client'
import type { SessionId } from '@squidharness/squid-session/types'
import {
  createNotificationSettings, installCompletionNotifications, NOTIFICATION_SETTINGS_KEY, notificationEnvironment,
  presentNotification, requestNotificationPermission, silencedSession,
  type DesktopNotificationBridge, type NotificationEnvironment, type NotificationSettings, type WebNotificationApi,
} from '../src/client/notifications.ts'
import { NotificationSettingsRow, type NotificationSettingsRowProps } from '../src/client/NotificationSettingsRow.tsx'
import { en, type WorkspaceKey } from '../src/client/locales.ts'

const sid = (id: string) => id as SessionId
const summary = (id: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id: sid(id), displayTitle: `title ${id}`, running: false, blank: false, updatedAt: 1, retainedBy: {}, ...extra,
})
const sessionList = (items: readonly SessionSummary[]): SessionListState => ({
  ids: items.map(item => item.id),
  byId: Object.fromEntries(items.map(item => [item.id, item])),
  phase: 'ready',
  projectionsBySession: {},
})
const workspaceList = (entries: Record<string, readonly string[]>): WorkspaceSnapshot => ({
  items: Object.entries(entries).map(([id, ids]) => ({
    workspaceId: id as WorkspaceId, path: `/projects/${id}`, title: id, sessionIds: ids.map(sid),
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  })),
  archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
})
const notification = (overrides: Partial<CompletionNotification> = {}): CompletionNotification => ({
  title: 'Refactor parser', body: 'Finished', sessionIds: [sid('s-1')], state: 'finished', sound: false, activate: vi.fn(), ...overrides,
})

/** A browser Notification constructor double recording every notification shown. */
function webNotifications(permission: NotificationPermission, answer: NotificationPermission = 'granted') {
  const requestPermission = vi.fn(async () => answer)
  class FakeNotification {
    static permission = permission
    static requestPermission = requestPermission
    onclick: ((event: Event) => void) | null = null
    close = vi.fn()
    constructor(readonly title: string, readonly options: { body: string; tag: string; silent: boolean }) {
      shown.push(this)
    }
  }
  const shown: FakeNotification[] = []
  const api: WebNotificationApi = FakeNotification
  return { api, shown, requestPermission }
}

function desktopBridge() {
  const listeners = new Set<(sessionId: string) => void>()
  const bridge = {
    show: vi.fn<DesktopNotificationBridge['show']>(async () => {}),
    setBadge: vi.fn<DesktopNotificationBridge['setBadge']>(async () => {}),
    onActivate: vi.fn((listener: (sessionId: string) => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }),
  } satisfies DesktopNotificationBridge
  return { bridge, activate: (id: string) => { for (const listener of listeners) listener(id) }, listeners }
}

const environment = (overrides: Partial<NotificationEnvironment> = {}): NotificationEnvironment => ({
  desktop: undefined, web: undefined, focusWindow: vi.fn(), playTone: vi.fn(), ...overrides,
})

beforeEach(() => { localStorage.clear() })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('notification settings', () => {
  it('AC-2 defaults to off, persists locally and resets malformed stored values', () => {
    const store = createNotificationSettings()
    expect(store.getSnapshot()).toEqual({ enabled: false, sound: false, hinted: false })
    store.set({ enabled: true, sound: true, hinted: true })
    expect(JSON.parse(localStorage.getItem(NOTIFICATION_SETTINGS_KEY) ?? 'null')).toEqual({ enabled: true, sound: true, hinted: true })
    expect(createNotificationSettings().getSnapshot()).toEqual({ enabled: true, sound: true, hinted: true })
    localStorage.setItem(NOTIFICATION_SETTINGS_KEY, JSON.stringify({ enabled: 'yes', sound: 1 }))
    expect(createNotificationSettings().getSnapshot()).toEqual({ enabled: false, sound: false, hinted: false })
  })
})

describe('notification environment', () => {
  it('prefers the Desktop bridge, falls back to the browser API, and has neither elsewhere', () => {
    const { bridge } = desktopBridge()
    const { api } = webNotifications('default')
    const focus = vi.fn()
    const desktopScope: typeof globalThis = Object.assign(Object.create(globalThis) as typeof globalThis, {
      squidDesktop: { protocolVersion: 1, notifications: bridge }, Notification: api, focus,
    })
    const desktop = notificationEnvironment(desktopScope)
    expect(desktop.desktop).toBe(bridge)
    expect(desktop.web).toBeUndefined()
    desktop.focusWindow()
    expect(focus).toHaveBeenCalledOnce()

    const web = notificationEnvironment(Object.assign(Object.create(globalThis) as typeof globalThis, {
      squidDesktop: { protocolVersion: 2, notifications: bridge }, Notification: api,
    }))
    expect(web.desktop).toBeUndefined()
    expect(web.web).toBe(api)

    const bare = Object.create(null) as typeof globalThis
    const none = notificationEnvironment(bare)
    expect(none.desktop).toBeUndefined()
    expect(none.web).toBeUndefined()
    expect(() => { none.playTone() }).not.toThrow()
  })

  it('AC-1 plays a short local tone through WebAudio', () => {
    const stop = vi.fn()
    const start = vi.fn()
    const close = vi.fn(async () => {})
    const connect = vi.fn((target: unknown) => target)
    const oscillator = { type: 'sine', frequency: { value: 0 }, connect, start, stop, onended: null as (() => void) | null }
    const gain = { gain: { value: 1 }, connect }
    class FakeAudio {
      readonly currentTime = 5
      readonly destination = {}
      readonly close = close
      createOscillator() { return oscillator }
      createGain() { return gain }
    }
    const scope: typeof globalThis = Object.assign(Object.create(null) as typeof globalThis, { AudioContext: FakeAudio })
    notificationEnvironment(scope).playTone()
    expect(oscillator.type).toBe('square')
    expect(start).toHaveBeenCalledOnce()
    expect(stop).toHaveBeenCalledWith(5.12)
    oscillator.onended?.()
    expect(close).toHaveBeenCalledOnce()
  })

  it('AC-2 asks for permission only where the platform needs it and keeps a denial off', async () => {
    expect(await requestNotificationPermission(environment({ desktop: desktopBridge().bridge }))).toBe(true)
    expect(await requestNotificationPermission(environment())).toBe(false)
    expect(await requestNotificationPermission(environment({ web: webNotifications('granted').api }))).toBe(true)
    expect(await requestNotificationPermission(environment({ web: webNotifications('denied').api }))).toBe(false)
    const asking = webNotifications('default', 'granted')
    expect(await requestNotificationPermission(environment({ web: asking.api }))).toBe(true)
    expect(asking.requestPermission).toHaveBeenCalledOnce()
    expect(await requestNotificationPermission(environment({ web: webNotifications('default', 'denied').api }))).toBe(false)
  })
})

describe('notification presenter', () => {
  it('AC-1 AC-3 shows a Desktop notification that names the Session it opens', async () => {
    const { bridge } = desktopBridge()
    presentNotification(environment({ desktop: bridge }), notification({ sound: true }))
    expect(bridge.show).toHaveBeenCalledWith({ title: 'Refactor parser', body: 'Finished', sessionId: 's-1', sound: true })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    bridge.show.mockRejectedValueOnce(new Error('gone'))
    presentNotification(environment({ desktop: bridge }), notification())
    await vi.waitFor(() => { expect(warn).toHaveBeenCalledOnce() })
  })

  it('AC-1 AC-3 shows a browser notification whose click focuses the window and opens the Session', () => {
    const web = webNotifications('granted')
    const env = environment({ web: web.api })
    const shown = notification({ sound: true })
    presentNotification(env, shown)
    expect(web.shown[0]?.title).toBe('Refactor parser')
    expect(web.shown[0]?.options).toEqual({ body: 'Finished', tag: 'squid-session-s-1', silent: true })
    expect(env.playTone).toHaveBeenCalledOnce()
    web.shown[0]?.onclick?.(new Event('click'))
    expect(env.focusWindow).toHaveBeenCalledOnce()
    expect(shown.activate).toHaveBeenCalledOnce()
    expect(web.shown[0]?.close).toHaveBeenCalledOnce()

    presentNotification(env, notification({ sound: false }))
    expect(env.playTone).toHaveBeenCalledOnce()
  })

  it('AC-2 shows nothing without permission or a notification API', () => {
    const denied = webNotifications('denied')
    presentNotification(environment({ web: denied.api }), notification())
    expect(denied.shown).toEqual([])
    expect(() => { presentNotification(environment(), notification()) }).not.toThrow()
  })
})

describe('silenced Sessions', () => {
  it('AC-2 silences muted Workspaces and subagent children only', () => {
    const sessions = sessionList([summary('a'), summary('b'), summary('child', { origin: 'subagent' })])
    const workspaces = workspaceList({ loud: ['a'], quiet: ['b'] })
    expect(silencedSession(sid('a'), sessions, workspaces, ['quiet'])).toBe(false)
    expect(silencedSession(sid('b'), sessions, workspaces, ['quiet'])).toBe(true)
    expect(silencedSession(sid('child'), sessions, workspaces, [])).toBe(true)
    expect(silencedSession(sid('orphan'), sessions, workspaces, ['quiet'])).toBe(false)
  })
})

describe('completion notification wiring', () => {
  const t = (key: WorkspaceKey, params?: Record<string, string | number>): string =>
    en[key].replace('{count}', String(params?.count ?? ''))

  async function wire(env: NotificationEnvironment) {
    const ctx = new Context()
    let options: CompletionWatchOptions | undefined
    const stop = vi.fn()
    ctx.provide('uiSession', {
      watchCompletions: (next: CompletionWatchOptions) => { options = next; return stop },
    })
    const settings = createSnapshotStore<NotificationSettings>({ enabled: false, sound: false, hinted: false })
    const sessions = createSnapshotStore(sessionList([summary('a'), summary('b')]))
    const workspaces = createSnapshotStore(workspaceList({ loud: ['a'], quiet: ['b'] }))
    const open = vi.fn()
    const hint = vi.fn()
    const sessionsService: Pick<ISessions, 'list'> = { list: sessions }
    const workspacesService: Pick<IWorkspaces, 'list'> = { list: workspaces }
    const fiber = ctx.plugin({
      apply: (child: Context) => {
        installCompletionNotifications(child, {
          sessions: sessionsService, workspaces: workspacesService, settings, environment: env,
          muted: () => ['quiet'], open, hint, t,
        })
      },
    })
    await fiber.await()
    await vi.waitFor(() => { expect(options).toBeDefined() })
    return { ctx, fiber, options: options!, stop, settings, sessions, open, hint }
  }

  it('AC-1 AC-2 AC-3 feeds the watcher with local preferences, titles, mute and navigation', async () => {
    const env = environment()
    const w = await wire(env)
    const { options } = w
    expect(options.enabled()).toBe(false)
    expect(options.sound()).toBe(false)
    w.settings.set({ enabled: true, sound: true, hinted: false })
    expect(options.enabled()).toBe(true)
    expect(options.sound()).toBe(true)
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    expect(options.windowFocused()).toBe(true)
    expect(options.silenced(sid('a'))).toBe(false)
    expect(options.silenced(sid('b'))).toBe(true)
    expect(options.title(sid('a'))).toBe('title a')
    expect(options.title(sid('unknown'))).toBe('unknown')
    const labels = options.labels()
    expect([labels.finished, labels.waiting]).toEqual(['Finished', 'Waiting for you'])
    expect(labels.many(3, 'finished')).toBe('3 Sessions finished')
    expect(labels.many(2, 'waiting')).toBe('2 Sessions waiting for you')
    options.show(notification())
    options.activate(sid('a'))
    expect(env.focusWindow).toHaveBeenCalledOnce()
    expect(w.open).toHaveBeenCalledWith('a')
    options.badge?.(2)
    await w.fiber.dispose()
    await vi.waitFor(() => { expect(w.stop).toHaveBeenCalledOnce() })
  })

  it('offers notifications once, after the first finished turn, only while they are off', async () => {
    const w = await wire(environment())
    const observed = w.options.observed!
    observed({ sessionId: sid('a'), state: 'waiting' })
    expect(w.hint).not.toHaveBeenCalled()
    observed({ sessionId: sid('a'), state: 'finished' })
    observed({ sessionId: sid('b'), state: 'finished' })
    expect(w.hint).toHaveBeenCalledOnce()
    expect(w.settings.getSnapshot().hinted).toBe(true)
    w.settings.set({ enabled: true, sound: false, hinted: false })
    observed({ sessionId: sid('a'), state: 'finished' })
    expect(w.hint).toHaveBeenCalledOnce()
  })

  it('AC-4 mirrors the finished-unseen count on the Desktop badge while notifications are on', async () => {
    const desktop = desktopBridge()
    const w = await wire(environment({ desktop: desktop.bridge }))
    w.options.badge?.(3)
    expect(desktop.bridge.setBadge).toHaveBeenLastCalledWith(0)
    w.settings.set({ enabled: true, sound: false, hinted: false })
    expect(desktop.bridge.setBadge).toHaveBeenLastCalledWith(3)
    w.options.badge?.(0)
    expect(desktop.bridge.setBadge).toHaveBeenLastCalledWith(0)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    desktop.bridge.setBadge.mockRejectedValueOnce(new Error('gone'))
    w.options.badge?.(1)
    await vi.waitFor(() => { expect(warn).toHaveBeenCalledOnce() })

    desktop.activate('b')
    expect(w.open).toHaveBeenCalledWith('b')
    await w.fiber.dispose()
    await vi.waitFor(() => { expect(desktop.listeners.size).toBe(0) })
  })
})

describe('notification settings rows', () => {
  const tRow = makeTranslate(en)

  function mount(overrides: Partial<NotificationSettingsRowProps> = {}) {
    const store = createSnapshotStore<NotificationSettings>({ enabled: false, sound: false, hinted: false })
    const saved = vi.fn()
    const setNotificationsEnabled = vi.fn(async (enabled: boolean) => {
      store.set({ ...store.getSnapshot(), enabled })
      return enabled
    })
    const setNotificationSound = vi.fn((sound: boolean) => { store.set({ ...store.getSnapshot(), sound }) })
    const props = {
      useNotificationSettings: <T,>(select: (value: NotificationSettings) => T): T => select(store.getSnapshot()),
      setNotificationsEnabled, setNotificationSound, saved, t: tRow,
      ...overrides,
    } satisfies Partial<NotificationSettingsRowProps>
    const view = render(<NotificationSettingsRow {...props as NotificationSettingsRowProps} />)
    return { store, saved, setNotificationsEnabled, setNotificationSound, view, props }
  }

  it('AC-2 turns notifications and the tone on from General Settings, sound only while on', async () => {
    const m = mount()
    const sound = screen.getByRole('switch', { name: 'Play a sound' })
    expect(sound.hasAttribute('disabled') || sound.getAttribute('aria-disabled') === 'true').toBe(true)
    fireEvent.click(screen.getByRole('switch', { name: 'Notify when a Session finishes' }))
    await vi.waitFor(() => { expect(m.saved).toHaveBeenCalledOnce() })
    expect(m.setNotificationsEnabled).toHaveBeenCalledWith(true)
    m.view.rerender(<NotificationSettingsRow {...m.props as NotificationSettingsRowProps} />)
    fireEvent.click(screen.getByRole('switch', { name: 'Play a sound' }))
    expect(m.setNotificationSound).toHaveBeenCalledWith(true)
    expect(m.saved).toHaveBeenCalledTimes(2)
  })

  it('AC-2 keeps the setting off and says so when the browser refuses permission', async () => {
    const m = mount({ setNotificationsEnabled: vi.fn(async () => false) })
    fireEvent.click(screen.getByRole('switch', { name: 'Notify when a Session finishes' }))
    expect(await screen.findByRole('status')).toHaveProperty('textContent', en['notifications.denied'])
    expect(m.saved).not.toHaveBeenCalled()
  })
})
