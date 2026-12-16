/** Typed preload operations exposed only by the Electron shell. */

import type { DesktopKeyboardApi, DesktopShortcutsApi } from '@squidharness/squid-client-shortcuts/protocol'
import type { IpcMainInvokeEvent } from 'electron'
import type { DesktopBrowserBridge } from '@squidharness/squid-client-ui-sidebar-browser/types'

/** IPC channel names kept private to the desktop application bundle. */
export const DESKTOP_IPC = {
  shortcutsInput: 'squid-desktop:shortcuts-input',
  shortcutsCloseWindow: 'squid-desktop:shortcuts-close-window',
  shortcutsGet: 'squid-desktop:shortcuts-get',
  shortcutsEdit: 'squid-desktop:shortcuts-edit',
  shortcutsChanged: 'squid-desktop:shortcuts-changed',
  shortcutsRecording: 'squid-desktop:shortcuts-recording',
  boot: 'squid-desktop:boot',
  enterWorkspace: 'squid-desktop:enter-workspace',
  onboardingActive: 'squid-desktop:onboarding-active',
  onboardingApiKey: 'squid-desktop:onboarding-api-key',
  bootFailed: 'squid-desktop:boot-failed',
  browserAcquire: 'squid-desktop:browser-acquire',
  browserRelease: 'squid-desktop:browser-release',
  browserOpenRequested: 'squid-desktop:browser-open-requested',
  directoryPick: 'squid-desktop:directory-pick',
  deviceInfo: 'squid-desktop:device-info',
  localeBootstrap: 'squid-desktop:locale-bootstrap',
  localeChanged: 'squid-desktop:locale-changed',
  updatesStatus: 'squid-desktop:updates-status',
  updatesOpen: 'squid-desktop:updates-open',
  updatesPresentation: 'squid-desktop:updates-presentation',
  nativeThemeSet: 'squid-desktop:native-theme-set',
  windowFullscreen: 'squid-desktop:window-fullscreen',
  windowsAppearance: 'squid-desktop:windows-appearance',
  windowsMenu: 'squid-desktop:windows-menu',
  notificationShow: 'squid-desktop:notification-show',
  notificationActivate: 'squid-desktop:notification-activate',
  badgeSet: 'squid-desktop:badge-set',
} as const

/** One local completion notification (specs/client/0009); text is the Session title and its state only. */
export interface DesktopCompletionNotification {
  readonly title: string
  readonly body: string
  /** Session opened when the user clicks the notification. */
  readonly sessionId: string
  /** Whether the system notification plays its sound. */
  readonly sound: boolean
}

/** Native completion notifications and the app icon badge (specs/client/0009). */
export interface DesktopNotificationsApi {
  /**
   * Show one system notification; nothing leaves the machine.
   * @param notification - title, state text, the Session it opens and the sound choice.
   */
  show(notification: DesktopCompletionNotification): Promise<void>
  /**
   * Set the app icon badge.
   * @param count - finished-unseen Sessions; 0 clears the badge.
   */
  setBadge(count: number): Promise<void>
  /**
   * Observe notification clicks after the main process focused the window.
   * @param listener - receives the clicked notification's Session id.
   * @returns disposer.
   */
  onActivate(listener: (sessionId: string) => void): () => void
}

/** Desktop release update state rendered by desktop-owned UI. */
export type DesktopUpdatePreparationFailureKind = 'stop-failed' | 'tasks-changed' | 'tasks-unavailable'

export interface DesktopUpdateState {
  readonly phase: 'idle' | 'checking' | 'available' | 'downloading' | 'verifying' | 'installing' | 'ready' | 'error'
  readonly version?: string
  readonly message?: string
  /** Main-owned diagnostics without subprocess output or credentials; hidden until expanded. */
  readonly technicalDetails?: string
  readonly percent?: number
  readonly failedOperation?: 'check' | 'download' | 'install'
  /** Main-owned preparation cause; UI wording is selected by the active locale. */
  readonly preparationFailure?: DesktopUpdatePreparationFailureKind
}

/** Classified failure copy selected by the Web locale without exposing raw updater diagnostics. */
export type DesktopUpdateFailureKind =
  | 'check'
  | 'check-network'
  | 'download'
  | 'download-network'
  | 'install'
  | 'install-network'
  | 'stop-failed'
  | 'tasks-changed'
  | 'tasks-unavailable'

/** Semantic status content; actions open main-process confirmation dialogs only. */
export interface DesktopUpdatePresentation {
  readonly phase: DesktopUpdateState['phase']
  readonly version?: string
  readonly percent?: number
  readonly failure?: DesktopUpdateFailureKind
}

/** Product documents cannot supply update versions, package URLs, or installation authorization. */
export interface SquidDesktopProductApi {
  readonly protocolVersion: 1
  readonly browser: DesktopBrowserBridge
  readonly keyboard: DesktopKeyboardApi
  readonly shortcuts: DesktopShortcutsApi
  /**
   * Local machine description for the feedback questionnaire.
   * @returns `name=value` fields separated by `; `, with no hostname, user name, or serial number.
   */
  deviceInfo(): Promise<string>
  readonly notifications: DesktopNotificationsApi
  readonly updates: {
    status(): Promise<DesktopUpdatePresentation>
    open(): Promise<void>
    subscribe(listener: (state: DesktopUpdatePresentation) => void): () => void
  }
}

/** Scheme of Desktop-owned application documents. */
export const SCHEME = 'squid-app'

/**
 * Reject IPC outside the allowed Desktop document origins.
 * @param event - IPC caller whose frame URL supplies the origin.
 * @param hostnames - Desktop document hosts allowed for this operation.
 */
export function assertDesktopSender(event: IpcMainInvokeEvent, hostnames: readonly string[]): void {
  const senderFrame = event.senderFrame
  if (senderFrame === null) throw new Error('squid desktop: rejected IPC without a sender frame')
  const url = new URL(senderFrame.url)
  if (url.protocol !== `${SCHEME}:` || !hostnames.includes(url.hostname)) {
    throw new Error('squid desktop: rejected IPC from an unowned renderer')
  }
}
