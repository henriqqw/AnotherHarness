/** Web-localized copy for the four shipped presets and declared copy for every other row. */

import { describe, expect, it } from 'vitest'
import { en, presetDisplayText, zh } from '../src/client/locales.ts'

const translate = (bundle: typeof en) => (key: keyof typeof en): string => bundle[key]

describe('preset display copy', () => {
  it.each([
    ['standard', 'presetStandardName', 'presetStandardDescription'],
    ['ptc', 'presetPtcName', 'presetPtcDescription'],
    ['minimal', 'presetMinimalName', 'presetMinimalDescription'],
    ['cordis', 'presetCordisName', 'presetCordisDescription'],
  ] as const)('localizes the shipped %s preset in English and Chinese', (id, nameKey, descriptionKey) => {
    const preset = { id }

    expect(presetDisplayText(preset, translate(en)))
      .toEqual({ name: en[nameKey], description: en[descriptionKey] })
    expect(presetDisplayText(preset, translate(zh)))
      .toEqual({ name: zh[nameKey], description: zh[descriptionKey] })
  })

  it('keeps declared metadata untranslated for named and unknown presets', () => {
    const fileCopy = { name: '我的标准', description: '团队自己的 preset。' }

    expect(presetDisplayText({ id: 'standard', ...fileCopy }, translate(en)))
      .toEqual(fileCopy)
    expect(presetDisplayText({ id: 'deployment-extra', ...fileCopy }, translate(en)))
      .toEqual(fileCopy)
    expect(presetDisplayText({ id: 'bare' }, translate(en)))
      .toEqual({ name: 'bare' })
  })
})

describe('Agent presets page copy', () => {
  it.each([
    'nav', 'sectionIntro', 'newPreset', 'use', 'inUse', 'moreActions', 'duplicate', 'edit', 'view',
    'duplicateRequest', 'editRequest', 'customEmpty', 'customEmptyDescription', 'customEmptyNoCreator',
  ] as const)('AC-23 localizes %s in English and Chinese with the same placeholders', (key) => {
    const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]!).sort()
    expect(en[key]).not.toBe('')
    expect(zh[key]).not.toBe('')
    expect(zh[key]).not.toBe(en[key])
    expect(placeholders(zh[key])).toEqual(placeholders(en[key]))
  })

  it('AC-23 names the preset by display name and id in both draft requests', () => {
    for (const bundle of [en, zh]) {
      for (const key of ['duplicateRequest', 'editRequest'] as const) {
        expect(bundle[key]).toContain('{name}')
        expect(bundle[key]).toContain('{id}')
      }
    }
  })
})
