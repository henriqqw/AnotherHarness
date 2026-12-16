/**
 * Move the Desktop data directory written under the pre-SQUID product name.
 *
 * Electron derives `userData` from the application name. Packaged builds were
 * named `AnotherHarness`, and unpackaged builds took the old package name, so
 * the first SQUID start renames that directory before anything opens it,
 * including the single-instance lock ([spec 0007](../../../specs/client/0007-rename-to-squid.md)).
 */

import { join } from 'node:path'
import { migrateLegacyDirectory, type LegacyDirectoryMigration } from '@squidharness/squid-home-paths'

/** Application names Electron used for `userData` before the SQUID rename. */
export const LEGACY_DESKTOP_NAMES = { packaged: 'AnotherHarness', unpackaged: '@anotherharness/ah-desktop' } as const

/** Electron `app` members the migration reads. */
export interface LegacyUserDataApp {
  /** Whether the running build is packaged. */
  readonly isPackaged: boolean
  /**
   * Resolve an Electron path.
   * @param name - `appData` for the parent directory or `userData` for the current data directory.
   * @returns the absolute path.
   */
  getPath(name: 'appData' | 'userData'): string
}

/**
 * Rename the pre-SQUID Desktop data directory to the current `userData` once.
 * @param app - Electron application, before `whenReady` and before the single-instance lock.
 * @returns the migration outcome.
 * @throws LegacyDirectoryMigrationError when the old directory exists alone and cannot be moved.
 */
export function migrateLegacyUserData(app: LegacyUserDataApp): LegacyDirectoryMigration {
  const legacyName = app.isPackaged ? LEGACY_DESKTOP_NAMES.packaged : LEGACY_DESKTOP_NAMES.unpackaged
  return migrateLegacyDirectory(join(app.getPath('appData'), legacyName), app.getPath('userData'))
}
