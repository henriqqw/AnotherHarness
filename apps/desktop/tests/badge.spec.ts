/** Native completion notifications and the app icon badge (specs/client/0009). */
import { describe, expect, it, vi } from 'vitest'
import { DESKTOP_IPC } from '../src/ipc.ts'
import {
  installDesktopNotifications, type NativeNotification, type NotificationSenderEvent, type NotificationWindow,
} from '../src/notifications.ts'

type Handler = (event: NotificationSenderEvent, ...args: unknown[]) => unknown

function fixture() {
  const handlers = new Map<string, Handler>()
  const frame = { url: 'squid-app://app/index.html' }
  const send = vi.fn<(channel: string, ...args: unknown[]) => void>()
  const window = {
    webContents: { mainFrame: frame, send },
    isDestroyed: vi.fn(() => false),
    isMinimized: vi.fn(() => false),
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
  } satisfies NotificationWindow
  let current: NotificationWindow | undefined = window
  interface ShownNotification {
    options: { title: string; body: string; silent: boolean }
    click: (() => void) | undefined
    show: ReturnType<typeof vi.fn<() => void>>
  }
  const notifications: ShownNotification[] = []
  const setBadgeCount = vi.fn<(count: number) => boolean>(() => true)
  const supported = { value: true }
  installDesktopNotifications({
    getWindow: () => current,
    ipc: { handle: (channel, listener) => { handlers.set(channel, listener) } },
    isSupported: () => supported.value,
    createNotification: (options) => {
      const record: ShownNotification = { options, click: undefined, show: vi.fn<() => void>() }
      notifications.push(record)
      const native: NativeNotification = {
        on: (_event, listener) => { record.click = listener },
        show: record.show,
      }
      return native
    },
    setBadgeCount,
  })
  const event: NotificationSenderEvent = { sender: window.webContents, senderFrame: frame }
  const call = (channel: string, value: unknown, from: NotificationSenderEvent = event): unknown => {
    const handler = handlers.get(channel)
    if (handler === undefined) throw new Error(`no handler for ${channel}`)
    return handler(from, value)
  }
  return { window, frame, send, notifications, setBadgeCount, supported, event, call, detach: () => { current = undefined } }
}

describe('Desktop app badge', () => {
  it('AC-4 sets the badge to the finished-unseen count and clears it at zero', () => {
    const f = fixture()
    f.call(DESKTOP_IPC.badgeSet, 3)
    f.call(DESKTOP_IPC.badgeSet, 1)
    f.call(DESKTOP_IPC.badgeSet, 0)
    expect(f.setBadgeCount.mock.calls).toEqual([[3], [1], [0]])
  })

  it('AC-4 rejects malformed counts and renderers other than the product window', () => {
    const f = fixture()
    for (const value of [-1, 1.5, '2', null]) expect(() => f.call(DESKTOP_IPC.badgeSet, value)).toThrow('invalid badge count')
    expect(() => f.call(DESKTOP_IPC.badgeSet, 1, { ...f.event, sender: {} })).toThrow('unowned renderer')
    expect(() => f.call(DESKTOP_IPC.badgeSet, 1, { ...f.event, senderFrame: null })).toThrow('unowned renderer')
    expect(() => f.call(DESKTOP_IPC.badgeSet, 1, { ...f.event, senderFrame: { url: 'squid-app://app/' } })).toThrow('unowned renderer')
    f.frame.url = 'squid-app://shell/startup.html'
    expect(() => f.call(DESKTOP_IPC.badgeSet, 1)).toThrow('unowned renderer')
    f.frame.url = 'squid-app://app/'
    f.window.isDestroyed.mockReturnValue(true)
    expect(() => f.call(DESKTOP_IPC.badgeSet, 1)).toThrow('unowned renderer')
    f.detach()
    expect(() => f.call(DESKTOP_IPC.badgeSet, 1)).toThrow('unowned renderer')
    expect(f.setBadgeCount).not.toHaveBeenCalled()
  })
})

describe('Desktop completion notifications', () => {
  it('shows a local notification and, on click, focuses the window and opens its Session', () => {
    const f = fixture()
    f.window.isMinimized.mockReturnValue(true)
    f.call(DESKTOP_IPC.notificationShow, { title: 'Refactor parser', body: 'Finished', sessionId: 's-1', sound: false })
    expect(f.notifications).toHaveLength(1)
    expect(f.notifications[0]?.options).toEqual({ title: 'Refactor parser', body: 'Finished', silent: true })
    expect(f.notifications[0]?.show).toHaveBeenCalledOnce()
    f.notifications[0]?.click?.()
    expect(f.window.restore).toHaveBeenCalledOnce()
    expect(f.window.show).toHaveBeenCalledOnce()
    expect(f.window.focus).toHaveBeenCalledOnce()
    expect(f.send).toHaveBeenCalledExactlyOnceWith(DESKTOP_IPC.notificationActivate, 's-1')
    f.window.isMinimized.mockReturnValue(false)
    f.notifications[0]?.click?.()
    expect(f.window.restore).toHaveBeenCalledOnce()
    expect(f.send).toHaveBeenCalledTimes(2)

    f.call(DESKTOP_IPC.notificationShow, { title: 't'.repeat(400), body: 'Waiting for you', sessionId: 's-2', sound: true })
    expect(f.notifications[1]?.options).toEqual({ title: 't'.repeat(256), body: 'Waiting for you', silent: false })
    f.window.isDestroyed.mockReturnValue(true)
    f.notifications[1]?.click?.()
    expect(f.send).toHaveBeenCalledTimes(2)
  })

  it('ignores clicks after the window changed and stays quiet where notifications are unsupported', () => {
    const f = fixture()
    f.call(DESKTOP_IPC.notificationShow, { title: 'A', body: 'Finished', sessionId: 's-1', sound: false })
    f.detach()
    f.notifications[0]?.click?.()
    expect(f.window.focus).not.toHaveBeenCalled()

    const g = fixture()
    g.supported.value = false
    g.call(DESKTOP_IPC.notificationShow, { title: 'A', body: 'Finished', sessionId: 's-1', sound: false })
    expect(g.notifications).toEqual([])
  })

  it('rejects malformed notifications', () => {
    const f = fixture()
    for (const value of [null, 'x', { title: 'A', body: 'B', sessionId: '', sound: false }, { title: 1, body: 'B', sessionId: 's', sound: false },
      { title: 'A', body: 'B', sessionId: 's', sound: 'yes' }]) {
      expect(() => f.call(DESKTOP_IPC.notificationShow, value)).toThrow('invalid notification')
    }
    expect(f.notifications).toEqual([])
  })
})
