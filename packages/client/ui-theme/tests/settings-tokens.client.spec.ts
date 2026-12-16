/** The Settings tokens the redesigned pages share, computed from the token values in both palettes (spec client/0004). */
import { describe, expect, it } from 'vitest'
import { baseSheet, contrast, dark, declarations, light, resolve } from './palette.ts'
import type { Palette, Rgb } from './palette.ts'

const [scales] = declarations(baseSheet, ':root')

/** Largest channel minus smallest: 0 for a pure gray. */
const spread = ([r, g, b]: Rgb): number => Math.max(r, g, b) - Math.min(r, g, b)

describe('Settings tokens', () => {
  it.each([
    ['light', light, '--dsw-alias-bg-layer-2'],
    ['light', light, '--dsw-alias-settings-card-fill'],
    ['dark', dark, '--dsw-alias-bg-layer-2'],
    ['dark', dark, '--dsw-alias-settings-card-fill'],
  ] as const)('AC-11 keeps %s secondary text at 4.5:1 on %s', (_mode, theme, surface) => {
    expect(contrast(theme, '--dsw-alias-settings-label-secondary', surface)).toBeGreaterThanOrEqual(4.5)
  })

  it('AC-11 sizes descriptions between 13 and 14 px', () => {
    const size = /^(\d+)px$/.exec(scales!.get('--dsw-settings-description-size') ?? '')
    expect(size).not.toBeNull()
    expect(Number(size![1])).toBeGreaterThanOrEqual(13)
    expect(Number(size![1])).toBeLessThanOrEqual(14)
  })

  it('AC-11 declares one control height', () => {
    expect(scales!.get('--dsw-control-height')).toBe('36px')
  })

  it.each([['light', light], ['dark', dark]] as const)('AC-11 paints the %s disabled primary button neutral gray', (_mode, theme: Palette) => {
    const fill = resolve(theme, '--dsw-alias-button-primary-disabled-fill')
    const label = resolve(theme, '--dsw-alias-button-primary-disabled-label')
    // The warm neutral steps lean a few points yellow; brand colors spread by far more.
    expect(spread(fill)).toBeLessThanOrEqual(12)
    expect(spread(label)).toBeLessThanOrEqual(12)
    expect(spread(resolve(theme, '--dsw-alias-button-primary-fill'))).toBeGreaterThan(30)
    expect(fill).not.toEqual(resolve(theme, '--dsw-alias-button-primary-fill'))
  })
})
