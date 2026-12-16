/** Settings shell dictionaries (spec client/0004 AC-23): every shell string exists in English and Chinese. */
import { describe, expect, it } from 'vitest'
import { en, zh } from '../src/client/locales.ts'

/** Shell strings added by the grouped, searchable Settings shell and the General page sections. */
const SHELL_KEYS = [
  'nav.group.general', 'nav.group.ai', 'nav.group.extensions', 'nav.group.data', 'nav.attention',
  'search.label', 'search.placeholder', 'search.empty', 'saved',
  'leave.title', 'leave.description', 'leave.discard', 'leave.keep', 'general.versionSearch',
  'general.description', 'general.section.appearance', 'general.section.sessions', 'general.section.language',
  'general.section.shortcuts', 'general.section.about',
] as const

describe('Settings shell dictionaries', () => {
  it('AC-23 keeps one key set in en and zh', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })

  it.each(SHELL_KEYS)('AC-23 localizes %s in en and zh', (key) => {
    expect(en[key].trim()).not.toBe('')
    expect(zh[key].trim()).not.toBe('')
  })
})
