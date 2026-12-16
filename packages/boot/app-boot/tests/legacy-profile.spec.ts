/** One-time migration of profiles written before the SQUID rename (specs/client/0007). */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { migrateLegacyProfile } from '../src/legacy-profile.ts'
import { PROFILE_PATCH_FILENAME, readProfileManifest } from '../src/index.ts'

const tempRoots: string[] = []
afterAll(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('migrateLegacyProfile', () => {
  it('moves a pre-rename manifest and patch to the squid names once, so the profile composes its bundles', () => {
    const dir = mkdtempSync(join(tmpdir(), 'squid-legacy-profile-'))
    tempRoots.push(dir)
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      name: 'ah-profile-web',
      private: true,
      dependencies: { '@anotherharness/ah-experimental-inspector': '1.0.0', 'left-pad': '1.3.0' },
      ah: { profile: { bundles: ['@anotherharness/ah-base', '@anotherharness/ah-web-app'] } },
    }))
    writeFileSync(join(dir, PROFILE_PATCH_FILENAME),
      '# Your patch layer for this ah profile\n- id: ui-settings-general\n  name: "@anotherharness/ah-client-ui-settings-general"\n')

    expect(migrateLegacyProfile('squid', dir)).toBe(true)
    expect(readProfileManifest('squid', dir)).toEqual({
      name: 'squid-profile-web',
      private: true,
      dependencies: { '@squidharness/squid-experimental-inspector': '1.0.0', 'left-pad': '1.3.0' },
      squid: { profile: { bundles: ['@squidharness/squid-base', '@squidharness/squid-web-app'] } },
    })
    expect(readFileSync(join(dir, PROFILE_PATCH_FILENAME), 'utf8')).toBe(
      '# Your patch layer for this squid profile\n- id: ui-settings-general\n  name: "@squidharness/squid-client-ui-settings-general"\n')

    const migrated = readFileSync(join(dir, 'package.json'), 'utf8')
    expect(migrateLegacyProfile('squid', dir)).toBe(false)
    expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(migrated)
  })

  it('leaves a profile that already has a squid field untouched', () => {
    const dir = mkdtempSync(join(tmpdir(), 'squid-current-profile-'))
    tempRoots.push(dir)
    const manifest = JSON.stringify({ squid: { profile: { bundles: ['@squidharness/squid-base'] } }, ah: { profile: { bundles: [] } } })
    writeFileSync(join(dir, 'package.json'), manifest)
    expect(migrateLegacyProfile('squid', dir)).toBe(false)
    expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(manifest)
  })
})
