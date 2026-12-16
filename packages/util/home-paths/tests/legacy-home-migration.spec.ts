import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  LEGACY_MIGRATION_MARKER, LegacyDirectoryMigrationError, legacyEnvironmentVariables, migrateLegacyDirectory, prepareSquidHome,
} from '../src/index.ts'

let osHome: string

beforeEach(() => { osHome = mkdtempSync(join(tmpdir(), 'squid-legacy-home-')) })
afterEach(() => { rmSync(osHome, { recursive: true, force: true }) })

function legacyHome(): string {
  const legacy = join(osHome, '.ah')
  mkdirSync(join(legacy, 'sessions'), { recursive: true })
  writeFileSync(join(legacy, 'sessions', 'log.jsonl'), 'kept\n')
  return legacy
}

describe('prepareSquidHome', () => {
  it('moves ~/.ah to ~/.squid once and marks the move (AC-1)', () => {
    const legacy = legacyHome()
    const first = prepareSquidHome({}, osHome)
    const home = join(osHome, '.squid')
    expect(first.home).toEqual({ kind: 'moved', from: legacy, to: home })
    expect(existsSync(legacy)).toBe(false)
    expect(readFileSync(join(home, 'sessions', 'log.jsonl'), 'utf8')).toBe('kept\n')
    expect(existsSync(join(home, LEGACY_MIGRATION_MARKER))).toBe(true)
    expect(existsSync(`${home}.migrating`)).toBe(false)
    expect(first.warnings).toEqual([`squid: moved ${legacy} to ${home}`])

    const second = prepareSquidHome({}, osHome)
    expect(second).toEqual({ home: { kind: 'absent' }, warnings: [] })
  })

  it('leaves both directories in place and warns when both exist (AC-2)', () => {
    const legacy = legacyHome()
    const home = join(osHome, '.squid')
    mkdirSync(home)
    const result = prepareSquidHome({}, osHome)
    expect(result.home).toEqual({ kind: 'both-exist', from: legacy, to: home })
    expect(existsSync(join(legacy, 'sessions', 'log.jsonl'))).toBe(true)
    expect(existsSync(join(home, LEGACY_MIGRATION_MARKER))).toBe(false)
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]).toContain('both exist')
  })

  it('ignores AH_* variables and names their SQUID_* replacements (AC-3)', () => {
    const result = prepareSquidHome({ AH_HOME: '/old', AH_SNAPSHOT: 'replay', PATH: '/bin' }, osHome)
    expect(result.warnings).toEqual([
      'squid: ignoring AH_HOME; rename it to SQUID_HOME',
      'squid: ignoring AH_SNAPSHOT; rename it to SQUID_SNAPSHOT',
    ])
    expect(legacyEnvironmentVariables({ AH_HOME: undefined })).toEqual([])
  })

  it('keeps ~/.ah when $SQUID_HOME selects another home', () => {
    const legacy = legacyHome()
    const result = prepareSquidHome({ SQUID_HOME: join(osHome, 'custom') }, osHome)
    expect(result.home).toEqual({ kind: 'absent' })
    expect(existsSync(legacy)).toBe(true)
  })
})

describe('migrateLegacyDirectory', () => {
  it('reports an absent legacy directory without creating anything', () => {
    expect(migrateLegacyDirectory(join(osHome, 'old'), join(osHome, 'new'))).toEqual({ kind: 'absent' })
    expect(existsSync(join(osHome, 'new'))).toBe(false)
  })

  it('fails loud and keeps the legacy directory when another process holds the lock', () => {
    const legacy = legacyHome()
    const home = join(osHome, '.squid')
    writeFileSync(`${home}.migrating`, '')
    expect(() => migrateLegacyDirectory(legacy, home)).toThrow(LegacyDirectoryMigrationError)
    expect(existsSync(legacy)).toBe(true)
  })

  it('fails loud and keeps the legacy directory when the rename fails', () => {
    const legacy = legacyHome()
    const target = join(osHome, 'missing-parent', '.squid')
    expect(() => migrateLegacyDirectory(legacy, target)).toThrow(LegacyDirectoryMigrationError)
    expect(existsSync(legacy)).toBe(true)
  })
})
