/** Filesystem ownership for the Electron-managed desktop installation. */

import { join } from 'node:path'
import { resolveSquidHome } from '@squidharness/squid-home-paths'

/** Stable desktop installation paths under the shared Harness home. */
export interface DesktopPaths {
  readonly profile: string
  readonly lock: string
}

/**
 * Resolve every Electron-owned path without changing the shared data roots.
 * @param squidHome - Harness home shared with npm-installed squid.
 * @returns immutable desktop path set.
 */
export function resolveDesktopPaths(squidHome: string = resolveSquidHome()): DesktopPaths {
  return {
    profile: join(squidHome, 'profiles', 'desktop'),
    lock: join(squidHome, 'profiles', 'desktop', 'lock'),
  }
}
