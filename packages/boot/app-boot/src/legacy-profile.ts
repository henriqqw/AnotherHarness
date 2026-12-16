/**
 * Migrate a profile written before the SQUID rename, once
 * ([spec 0007](../../../../specs/client/0007-rename-to-squid.md)).
 *
 * A profile directory moved from `~/.ah` still declares `ah.profile.bundles` and
 * names `@anotherharness/*` packages. Read as is, it composes no bundle and the
 * app boots empty, so the profile loader calls {@link migrateLegacyProfile}
 * before it reads the manifest.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { legacyPluginReplacement } from './legacy-plugin-names.ts'

/** A profile manifest as JSON, before the field checks of the profile loader. */
type ManifestRecord = Record<string, unknown> & {
  name?: unknown
  dependencies?: Record<string, string>
  ah?: { profile?: { bundles?: string[] } & Record<string, unknown> } & Record<string, unknown>
  squid?: unknown
}

/** Rename a pre-SQUID package; other names pass through. */
function rename(name: string): string {
  return legacyPluginReplacement(name) ?? name
}

/**
 * Move a pre-rename profile to the SQUID names.
 *
 * When `package.json` has an `ah` field and no `squid` field, the field moves to
 * `squid`, pre-rename package names in its bundles and dependencies take their
 * SQUID names, and `cordis.patch.yml` gets the same renames. A profile with a
 * `squid` field is left alone, so a second call changes nothing.
 * @param binName - the diagnostic prefix on read errors.
 * @param dir - the profile directory.
 * @returns whether the profile was rewritten.
 */
export function migrateLegacyProfile(binName: string, dir: string): boolean {
  const manifestPath = join(dir, 'package.json')
  if (!existsSync(manifestPath)) return false
  let manifest: ManifestRecord
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ManifestRecord
  } catch (error) {
    throw new Error(`${binName}: failed to read profile manifest ${manifestPath}: ${String(error)}`)
  }
  if (manifest === null || typeof manifest !== 'object' || manifest.ah === undefined || manifest.squid !== undefined) return false
  const { ah: legacy, ...rest } = manifest
  const bundles = legacy.profile?.bundles
  const migrated: ManifestRecord = {
    ...rest,
    ...(typeof rest.name === 'string' ? { name: rest.name.replace(/^ah-profile-/u, 'squid-profile-') } : {}),
    ...(rest.dependencies === undefined ? {} : {
      dependencies: Object.fromEntries(Object.entries(rest.dependencies).map(([name, range]) => [rename(name), range])),
    }),
    squid: {
      ...legacy,
      ...(legacy.profile === undefined ? {} : {
        profile: { ...legacy.profile, ...(bundles === undefined ? {} : { bundles: bundles.map(rename) }) },
      }),
    },
  }
  writeFileSync(manifestPath, JSON.stringify(migrated, undefined, 2) + '\n')
  const patchPath = join(dir, 'cordis.patch.yml')
  if (existsSync(patchPath)) {
    const patch = readFileSync(patchPath, 'utf8')
    const next = patch
      .replace(/@anotherharness\/[a-z0-9][a-z0-9._-]*/gu, rename)
      .replace('this ah profile', 'this squid profile')
    if (next !== patch) writeFileSync(patchPath, next)
  }
  return true
}
