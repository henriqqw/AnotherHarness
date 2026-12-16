import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LEGACY_DESKTOP_NAMES, migrateLegacyUserData } from '../src/legacy-user-data.ts'

let appData: string

beforeEach(() => { appData = mkdtempSync(join(tmpdir(), 'squid-desktop-user-data-')) })
afterEach(() => { rmSync(appData, { recursive: true, force: true }) })

function fakeApp(isPackaged: boolean) {
  return {
    isPackaged,
    getPath: (name: 'appData' | 'userData') => name === 'appData' ? appData : join(appData, 'SQUID'),
  }
}

describe('migrateLegacyUserData', () => {
  it('moves the packaged AnotherHarness directory to the SQUID userData once (AC-4)', () => {
    const legacy = join(appData, LEGACY_DESKTOP_NAMES.packaged)
    mkdirSync(legacy)
    writeFileSync(join(legacy, 'desktop-settings.json'), '{"tray":true}')

    expect(migrateLegacyUserData(fakeApp(true))).toEqual({ kind: 'moved', from: legacy, to: join(appData, 'SQUID') })
    expect(readFileSync(join(appData, 'SQUID', 'desktop-settings.json'), 'utf8')).toBe('{"tray":true}')
    expect(existsSync(legacy)).toBe(false)
    expect(migrateLegacyUserData(fakeApp(true))).toEqual({ kind: 'absent' })
  })

  it('reads the old package name for unpackaged builds', () => {
    const legacy = join(appData, LEGACY_DESKTOP_NAMES.unpackaged)
    mkdirSync(legacy, { recursive: true })
    expect(migrateLegacyUserData(fakeApp(false))).toEqual({ kind: 'moved', from: legacy, to: join(appData, 'SQUID') })
  })
})
