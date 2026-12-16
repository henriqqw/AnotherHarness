import { describe, expect, it } from 'vitest'
import { assertNoLegacyPluginNames, legacyPluginReplacement } from '../src/legacy-plugin-names.ts'

describe('legacyPluginReplacement', () => {
  it('maps every pre-SQUID package form to its SQUID name', () => {
    expect(legacyPluginReplacement('@anotherharness/ah-tool-bash')).toBe('@squidharness/squid-tool-bash')
    expect(legacyPluginReplacement('@anotherharness/ah')).toBe('@squidharness/squid')
    expect(legacyPluginReplacement('@anotherharness/ah/bin')).toBe('@squidharness/squid/bin')
    expect(legacyPluginReplacement('@anotherharness/cordis-plugin-group')).toBe('@squidharness/cordis-plugin-group')
    expect(legacyPluginReplacement('@squidharness/squid-tool-bash')).toBeUndefined()
    expect(legacyPluginReplacement('./local-plugin.ts')).toBeUndefined()
  })
})

describe('assertNoLegacyPluginNames', () => {
  it('fails a cordis.yml row that names a pre-SQUID package and names the replacement (AC-7)', () => {
    expect(() => { assertNoLegacyPluginNames([
      { id: 'bash', name: '@anotherharness/ah-tool-bash' },
      { id: 'fs', name: '@squidharness/squid-tool-fs' },
    ]) }).toThrow('squid: cordis.yml names packages from before the SQUID rename; replace @anotherharness/ah-tool-bash -> @squidharness/squid-tool-bash')
  })

  it('accepts rows that use SQUID names', () => {
    expect(() => { assertNoLegacyPluginNames([{ id: 'fs', name: '@squidharness/squid-tool-fs' }]) }).not.toThrow()
  })
})
