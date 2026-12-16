/**
 * Completion notifications (specs/client/0009), presentation side: the local
 * preference store, the per-Workspace mute rule, and the presenter that shows
 * a notification through the Desktop bridge or the browser's Notification
 * API. Everything stays on the machine: the Desktop bridge calls the local
 * main process, the browser API shows a system notification, and the
 * optional sound is a short tone synthesized in the page.
 */
import type { Context } from '@squidharness/cordis'
import { createSnapshotStore, type SnapshotStore } from '@squidharness/squid-client-store'
import type { ISessions, SessionListState } from '@squidharness/squid-api-session-controller/client'
import type { IWorkspaces, WorkspaceSnapshot } from '@squidharness/squid-api-workspace-controller/client'
import type {} from '@squidharness/squid-client-ui-session/client'
import type { WorkspaceKey } from './locales.ts'
import type { CompletionNotification } from '@squidharness/squid-client-ui-session/client'
import type { SessionId } from '@squidharness/squid-session/types'

/** Local notification preferences; off by default. */
export interface NotificationSettings {
  /** Notify when a Session finishes or waits while the window is not focused. */
  readonly enabled: boolean
  /** Play a short tone with each notification. */
  readonly sound: boolean
  /** Whether the one-time hint offering to turn notifications on was shown. */
  readonly hinted: boolean
}

/** Browser storage key of {@link NotificationSettings}; nothing leaves the machine. */
export const NOTIFICATION_SETTINGS_KEY = 'squid.notifications.v1'

/**
 * Create the persisted notification preference store.
 * @returns a store restored from browser storage, with malformed fields reset.
 */
export function createNotificationSettings(): SnapshotStore<NotificationSettings> {
  const store = createSnapshotStore<NotificationSettings>(
    { enabled: false, sound: false, hinted: false },
    { flush: 'sync', persist: { name: NOTIFICATION_SETTINGS_KEY } },
  )
  const stored: Partial<Record<keyof NotificationSettings, unknown>> = store.getSnapshot()
  store.set({
    enabled: stored.enabled === true,
    sound: stored.sound === true,
    hinted: stored.hinted === true,
  })
  return store
}

/** The Desktop preload's notification bridge (`squidDesktop.notifications`). */
export interface DesktopNotificationBridge {
  show(notification: { title: string; body: string; sessionId: string; sound: boolean }): Promise<void>
  setBadge(count: number): Promise<void>
  onActivate(listener: (sessionId: string) => void): () => void
}

/** The browser Notification constructor surface the presenter uses. */
export interface WebNotificationApi {
  readonly permission: NotificationPermission
  requestPermission(): Promise<NotificationPermission>
  new (title: string, options: { body: string; tag: string; silent: boolean }): { onclick: ((event: Event) => void) | null; close(): void }
}

/** Where notifications go: the Desktop bridge, the browser API, or nowhere. */
export interface NotificationEnvironment {
  readonly desktop: DesktopNotificationBridge | undefined
  readonly web: WebNotificationApi | undefined
  /** Bring the app window forward. */
  readonly focusWindow: () => void
  /** Play the short notification tone. */
  readonly playTone: () => void
}

/**
 * Read the notification environment of this page.
 * @param scope - global object; the Desktop preload installs `squidDesktop` on it.
 * @returns the bridges present; both absent where neither exists.
 */
export function notificationEnvironment(scope: typeof globalThis): NotificationEnvironment {
  type Carrier = typeof globalThis & {
    squidDesktop?: { protocolVersion: number; notifications?: DesktopNotificationBridge }
  }
  const carrier: Carrier = scope
  const desktop = carrier.squidDesktop?.protocolVersion === 1 ? carrier.squidDesktop.notifications : undefined
  const web: WebNotificationApi | undefined = desktop === undefined && 'Notification' in scope ? scope.Notification : undefined
  return {
    desktop,
    web,
    // Node-hosted client runs (e2e) have no window to focus.
    focusWindow: () => { if (typeof scope.focus === 'function') scope.focus() },
    playTone: () => {
      if (!('AudioContext' in scope)) return
      const Audio = scope.AudioContext
      const audio = new Audio()
      const oscillator = audio.createOscillator()
      const gain = audio.createGain()
      oscillator.type = 'square'
      oscillator.frequency.value = 880
      gain.gain.value = 0.04
      oscillator.connect(gain).connect(audio.destination)
      oscillator.onended = () => { void audio.close() }
      oscillator.start()
      oscillator.stop(audio.currentTime + 0.12)
    },
  }
}

/**
 * Ask for permission to notify where the platform needs it.
 * @param environment - notification environment.
 * @returns whether notifications can be shown; a browser denial returns false.
 */
export async function requestNotificationPermission(environment: NotificationEnvironment): Promise<boolean> {
  if (environment.desktop !== undefined) return true
  const web = environment.web
  if (web === undefined) return false
  if (web.permission === 'granted') return true
  if (web.permission === 'denied') return false
  return await web.requestPermission() === 'granted'
}

/**
 * Show one notification through the environment.
 * @param environment - notification environment.
 * @param notification - composed notification.
 */
export function presentNotification(environment: NotificationEnvironment, notification: CompletionNotification): void {
  const [sessionId] = notification.sessionIds
  /* v8 ignore next -- the watcher never composes an empty notification */
  if (sessionId === undefined) return
  if (environment.desktop !== undefined) {
    void environment.desktop.show({ title: notification.title, body: notification.body, sessionId, sound: notification.sound })
      .catch((error: unknown) => { console.warn('completion notification failed:', error) })
    return
  }
  const web = environment.web
  if (web === undefined || web.permission !== 'granted') return
  const shown = new web(notification.title, { body: notification.body, tag: `squid-session-${sessionId}`, silent: true })
  shown.onclick = () => {
    environment.focusWindow()
    notification.activate()
    shown.close()
  }
  if (notification.sound) environment.playTone()
}

/**
 * Whether a Session stays quiet: subagent children, whose parent already
 * reports their work, and Sessions of a muted Workspace.
 * @param sessionId - Session that changed.
 * @param sessions - Session list.
 * @param workspaces - Workspace list.
 * @param muted - muted Workspace ids.
 * @returns true when no notification may name this Session.
 */
export function silencedSession(
  sessionId: SessionId,
  sessions: SessionListState,
  workspaces: WorkspaceSnapshot,
  muted: readonly string[],
): boolean {
  const summary = sessions.byId[sessionId]
  if (summary?.origin === 'subagent') return true
  const workspace = workspaces.items.find(item => item.sessionIds.includes(sessionId))
  return workspace !== undefined && muted.includes(workspace.workspaceId)
}

/** Policy inputs of {@link installCompletionNotifications}. */
export interface CompletionNotificationWiring {
  readonly sessions: Pick<ISessions, 'list'>
  readonly workspaces: Pick<IWorkspaces, 'list'>
  readonly settings: SnapshotStore<NotificationSettings>
  readonly environment: NotificationEnvironment
  /** Muted Workspace ids from the browser's viewing store. */
  readonly muted: () => readonly string[]
  /** Open a Session in the main view. */
  readonly open: (sessionId: SessionId) => void
  /** Offer once to turn notifications on. */
  readonly hint: () => void
  /** `workspace` namespace translator. */
  readonly t: (key: WorkspaceKey, params?: Record<string, string | number>) => string
}

/**
 * Watch Session status through `ctx.uiSession` and present completion
 * notifications, the one-time hint and the Desktop badge (specs/client/0009).
 * Optional: without the Session status service nothing is watched.
 * @param ctx - client root context.
 * @param wiring - preference store, environment and navigation.
 */
export function installCompletionNotifications(ctx: Context, wiring: CompletionNotificationWiring): void {
  const { settings, environment, t } = wiring
  ctx.inject(['uiSession'], (scope) => {
    let unseen = 0
    const publishBadge = (): void => {
      void environment.desktop?.setBadge(settings.getSnapshot().enabled ? unseen : 0)
        .catch((error: unknown) => { console.warn('app badge update failed:', error) })
    }
    scope.effect(() => {
      const stop = scope.uiSession.watchCompletions({
        enabled: () => settings.getSnapshot().enabled,
        sound: () => settings.getSnapshot().sound,
        windowFocused: () => typeof document !== 'undefined' && document.hasFocus(),
        silenced: sessionId => silencedSession(
          sessionId, wiring.sessions.list.getSnapshot(), wiring.workspaces.list.getSnapshot(), wiring.muted(),
        ),
        title: sessionId => wiring.sessions.list.getSnapshot().byId[sessionId]?.displayTitle ?? sessionId,
        labels: () => ({
          finished: t('notifications.finished'),
          waiting: t('notifications.waiting'),
          many: (count, state) => t(state === 'waiting' ? 'notifications.many.waiting' : 'notifications.many.finished', { count }),
        }),
        show: (notification) => { presentNotification(environment, notification) },
        activate: (sessionId) => {
          environment.focusWindow()
          wiring.open(sessionId)
        },
        observed: (transition) => {
          const current = settings.getSnapshot()
          if (transition.state !== 'finished' || current.enabled || current.hinted) return
          settings.set({ ...current, hinted: true })
          wiring.hint()
        },
        badge: (count) => {
          unseen = count
          publishBadge()
        },
      })
      const stopSettings = settings.subscribe(publishBadge)
      const stopActivate = environment.desktop?.onActivate((sessionId) => { wiring.open(sessionId as SessionId) })
      return () => {
        stop()
        stopSettings()
        stopActivate?.()
      }
    }, 'ui-workspace: completion notifications')
  })
}
