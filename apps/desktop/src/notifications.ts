/** Native completion notifications and the app icon badge for the local product window (specs/client/0009). */

import { DESKTOP_IPC, SCHEME, type DesktopCompletionNotification } from './ipc.ts'

/** The window members the notification handlers use. */
export interface NotificationWindow {
  readonly webContents: {
    readonly mainFrame: unknown
    send(channel: string, ...args: unknown[]): void
  }
  isDestroyed(): boolean
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
}

/** The IPC sender facts checked before any notification or badge change. */
export interface NotificationSenderEvent {
  readonly sender: unknown
  readonly senderFrame: { readonly url: string } | null
}

/** One native notification handle. */
export interface NativeNotification {
  on(event: 'click', listener: () => void): unknown
  show(): void
}

/** Electron surfaces the handlers need, passed in so the module stays testable. */
export interface DesktopNotificationDeps {
  /** Current product window; shell pages, subframes and other windows are rejected. */
  readonly getWindow: () => NotificationWindow | undefined
  readonly ipc: {
    handle(channel: string, listener: (event: NotificationSenderEvent, ...args: unknown[]) => unknown): void
  }
  /** Whether the platform shows notifications at all. */
  readonly isSupported: () => boolean
  readonly createNotification: (options: { title: string; body: string; silent: boolean }) => NativeNotification
  /** `app.setBadgeCount`; Windows ignores it, macOS and Linux (Unity) show it. */
  readonly setBadgeCount: (count: number) => boolean
}

const MAX_TEXT = 256

function ownedWindow(deps: DesktopNotificationDeps, event: NotificationSenderEvent): NotificationWindow {
  const window = deps.getWindow()
  if (window === undefined || window.isDestroyed() || event.sender !== window.webContents
    || event.senderFrame === null || event.senderFrame !== window.webContents.mainFrame
    || !event.senderFrame.url.startsWith(`${SCHEME}://app/`)) {
    throw new Error('squid desktop: rejected notification from an unowned renderer')
  }
  return window
}

function notificationOf(value: unknown): DesktopCompletionNotification {
  if (typeof value !== 'object' || value === null) throw new TypeError('squid desktop: invalid notification')
  const { title, body, sessionId, sound } = value as Partial<Record<keyof DesktopCompletionNotification, unknown>>
  if (typeof title !== 'string' || typeof body !== 'string' || typeof sessionId !== 'string' || sessionId === ''
    || typeof sound !== 'boolean') throw new TypeError('squid desktop: invalid notification')
  return { title: title.slice(0, MAX_TEXT), body: body.slice(0, MAX_TEXT), sessionId, sound }
}

/**
 * Install the application-lifetime notification and badge IPC handlers.
 * A click restores and focuses the product window, then tells the renderer
 * which Session to open. Nothing is sent off the machine.
 * @param deps - Electron surfaces and the current product window.
 */
export function installDesktopNotifications(deps: DesktopNotificationDeps): void {
  deps.ipc.handle(DESKTOP_IPC.notificationShow, (event, value) => {
    const window = ownedWindow(deps, event)
    const notification = notificationOf(value)
    if (!deps.isSupported()) return
    const native = deps.createNotification({ title: notification.title, body: notification.body, silent: !notification.sound })
    native.on('click', () => {
      const current = deps.getWindow()
      if (current !== window || window.isDestroyed()) return
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
      window.webContents.send(DESKTOP_IPC.notificationActivate, notification.sessionId)
    })
    native.show()
  })
  deps.ipc.handle(DESKTOP_IPC.badgeSet, (event, value) => {
    ownedWindow(deps, event)
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new TypeError('squid desktop: invalid badge count')
    deps.setBadgeCount(value)
  })
}
