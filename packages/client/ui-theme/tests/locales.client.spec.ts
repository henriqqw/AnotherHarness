/** The `settings.theme` dictionaries (spec client/0004 AC-23). */
import { describe, expect, it } from 'vitest'
import { en, zh } from '../src/client/locales.ts'

describe('settings.theme dictionaries', () => {
  it('AC-23 carries the Reset and font-size preview copy in en and zh, with the row placeholder', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    for (const dictionary of [en, zh]) {
      expect(dictionary.reset).not.toBe('')
      expect(dictionary['fontSize.preview']).not.toBe('')
      expect(dictionary['reset.label']).toContain('{row}')
    }
    expect(en.reset).toBe('Reset')
    expect(zh.reset).toBe('重置')
  })
})
