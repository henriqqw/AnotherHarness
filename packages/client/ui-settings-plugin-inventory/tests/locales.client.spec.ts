/** Built-in plugins dictionaries (spec client/0004 AC-23): every page string exists in English and Chinese. */
import { describe, expect, it } from 'vitest'
import { en, zh } from '../src/client/locales.ts'

/** Strings the category groups, filter chips, and disabled reasons added. */
const PAGE_KEYS = [
  'reasonFailed', 'reasonFailedUnknown', 'reasonCondition', 'reasonConditionGroup', 'reasonProfile',
  'stateFilter', 'categoryFilter', 'filterAll', 'filterEnabled', 'filterDisabled', 'filterFailed', 'filterAllCategories',
  'categoryModels', 'categoryTools', 'categoryContext', 'categorySessions', 'categoryAgents', 'categoryInterface',
  'categoryIntegrations', 'categoryOther',
] as const

describe('Built-in plugins dictionaries', () => {
  it('AC-23 keeps one key set in en and zh', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })

  it.each(PAGE_KEYS)('AC-23 localizes %s in en and zh', (key) => {
    expect(en[key].trim()).not.toBe('')
    expect(zh[key].trim()).not.toBe('')
  })

  it('AC-23 keeps the failure placeholder in both languages', () => {
    expect(en.reasonFailed).toContain('{error}')
    expect(zh.reasonFailed).toContain('{error}')
  })
})
