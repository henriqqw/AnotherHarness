// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { copyLegacyStorageKeys } from '../src/legacy-storage.ts'

describe('copyLegacyStorageKeys', () => {
  beforeEach(() => { localStorage.clear() })

  it('copies ah.* entries to squid.* without overwriting new entries (AC-5)', () => {
    localStorage.setItem('ah.keybindings.v1', '{"old":true}')
    localStorage.setItem('ah.sidebar-right.v1', 'legacy')
    localStorage.setItem('squid.sidebar-right.v1', 'current')
    localStorage.setItem('unrelated', 'x')

    expect(copyLegacyStorageKeys(localStorage)).toBe(1)
    expect(localStorage.getItem('squid.keybindings.v1')).toBe('{"old":true}')
    expect(localStorage.getItem('squid.sidebar-right.v1')).toBe('current')
    expect(localStorage.getItem('ah.keybindings.v1')).toBe('{"old":true}')
    expect(localStorage.getItem('squid.unrelated')).toBeNull()

    expect(copyLegacyStorageKeys(localStorage)).toBe(0)
  })
})
