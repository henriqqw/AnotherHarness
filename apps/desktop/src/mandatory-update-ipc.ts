/** Dependency-free IPC names shared with the sandboxed mandatory-update preload. */
export const MANDATORY_IPC = {
  status: 'squid-desktop:mandatory-status', state: 'squid-desktop:mandatory-state', action: 'squid-desktop:mandatory-action',
} as const
