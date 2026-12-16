/** Shared names for the desktop Platform bridge. */
/** Private desktop channels; the Platform renderer receives bootstrap and locale updates. */
export const PLATFORM_IPC = {
  bootstrap: 'squid-platform:bootstrap',
  localeChanged: 'squid-platform:locale-changed',
  open: 'squid-platform:open',
  bounds: 'squid-platform:bounds',
  close: 'squid-platform:close',
} as const

/** Resolved Platform language; Desktop resolves the system preference before sending it. */
export type PlatformLocale = 'en_US' | 'zh_CN'
