/** The design-platform sheet maps the retro terminal palette (specs/client/0005) onto the aliases with readable contrast. */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const sheet = readFileSync(new URL('../src/styles/design-platform.css', import.meta.url), 'utf8')

/**
 * Collect the custom properties declared by each top-level rule for one selector, in source order.
 * @param selector - Exact rule selector.
 * @returns one declaration map per matching rule.
 */
function declarations(selector: string): Map<string, string>[] {
  const rules: Map<string, string>[] = []
  const pattern = new RegExp(`^${selector.replace(/[[\]]/g, '\\$&')} \\{\\n([\\s\\S]*?)\\n\\}`, 'gm')
  for (const match of sheet.matchAll(pattern)) {
    const map = new Map<string, string>()
    for (const line of match[1]!.split('\n')) {
      const declaration = /^\s*(--[\w-]+):\s*(.+);$/.exec(line)
      if (declaration) map.set(declaration[1]!, declaration[2]!)
    }
    rules.push(map)
  }
  return rules
}

const [lightStatic, lightAlias] = declarations('body')
const [darkStatic, darkAlias] = declarations('body[data-ds-dark-theme]')
const light = new Map([...lightStatic!, ...lightAlias!])
// The dark rules match `body` too, so they layer over the light declarations.
const dark = new Map([...light, ...darkStatic!, ...darkAlias!])

/**
 * Resolve a custom property to an sRGB triple through `var()` references.
 * @param theme - Declarations in effect.
 * @param name - Custom property name.
 * @returns the red, green and blue channels.
 */
function resolve(theme: Map<string, string>, name: string): [number, number, number] {
  const value = theme.get(name)
  if (value === undefined) throw new Error(`${name} is not declared`)
  const reference = /^var\((--[\w-]+)\)$/.exec(value)
  if (reference) return resolve(theme, reference[1]!)
  const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value)
  if (!rgb) throw new Error(`${name} is not an opaque rgb() color: ${value}`)
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
}

function hex(color: [number, number, number]): string {
  return `#${color.map(channel => channel.toString(16).padStart(2, '0')).join('')}`.toUpperCase()
}

function luminance(color: [number, number, number]): number {
  const [r, g, b] = color.map((channel) => {
    const value = channel / 255
    return value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(theme: Map<string, string>, foreground: string, background: string): number {
  const levels = [luminance(resolve(theme, foreground)), luminance(resolve(theme, background))]
  const [high, low] = levels.sort((a, b) => b - a) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

const boot = readFileSync(new URL('../src/boot-theme.ts', import.meta.url), 'utf8')

describe('retro materials', () => {
  it('AC-2 paints the near-black dark materials with the signal red accent that the boot paint matches', () => {
    expect(hex(resolve(dark, '--dsw-alias-bg-base'))).toBe('#0A0A0B')
    expect(hex(resolve(dark, '--dsw-specific-sidebar-fill'))).toBe('#070708')
    expect(hex(resolve(dark, '--dsw-alias-bg-rail'))).toBe('#070708')
    expect(hex(resolve(dark, '--dsw-alias-bg-layer-1'))).toBe('#111214')
    expect(hex(resolve(dark, '--dsw-alias-border-hair'))).toBe('#1E1F22')
    expect(hex(resolve(dark, '--dsw-alias-button-primary-fill'))).toBe('#EF3347')
    expect(hex(resolve(dark, '--dsw-alias-brand-marker'))).toBe('#EF3347')
    expect(boot).toContain("DARK_BACKGROUND = '#0A0A0B'")
  })

  it('AC-2 paints the paper light materials with the deep red accent that the boot paint matches', () => {
    expect(hex(resolve(light, '--dsw-alias-bg-base'))).toBe('#F2F1EC')
    expect(hex(resolve(light, '--dsw-alias-bg-layer-1'))).toBe('#FAFAF7')
    expect(hex(resolve(light, '--dsw-alias-bg-rail'))).toBe('#E9E8E2')
    expect(hex(resolve(light, '--dsw-alias-button-primary-fill'))).toBe('#C8102E')
    expect(hex(resolve(light, '--dsw-alias-brand-marker'))).toBe('#C8102E')
    expect(hex(resolve(light, '--dsw-alias-link'))).toBe('#C8102E')
    expect(boot).toContain("LIGHT_BACKGROUND = '#F2F1EC'")
  })

  it.each([
    ['light', light, '--dsw-alias-label-primary', '--dsw-alias-bg-base'],
    ['light', light, '--dsw-alias-label-secondary', '--dsw-alias-bg-base'],
    ['light', light, '--dsw-alias-label-tertiary', '--dsw-alias-bg-base'],
    ['light', light, '--dsw-alias-label-primary-foreground', '--dsw-alias-button-primary-fill'],
    ['light', light, '--dsw-alias-link', '--dsw-alias-bg-base'],
    ['light', light, '--dsw-alias-brand-accent-text', '--dsw-alias-bg-base'],
    ['light', light, '--dsw-alias-label-primary', '--dsw-specific-bubble'],
    ['dark', dark, '--dsw-alias-label-primary', '--dsw-alias-bg-base'],
    ['dark', dark, '--dsw-alias-label-secondary', '--dsw-alias-bg-base'],
    ['dark', dark, '--dsw-alias-label-tertiary', '--dsw-alias-bg-base'],
    ['dark', dark, '--dsw-alias-label-tertiary', '--dsw-alias-bg-layer-1'],
    ['dark', dark, '--dsw-alias-label-primary-foreground', '--dsw-alias-button-primary-fill'],
    ['dark', dark, '--dsw-alias-link', '--dsw-alias-bg-base'],
    ['dark', dark, '--dsw-alias-brand-accent-text', '--dsw-alias-bg-base'],
    ['dark', dark, '--dsw-static-brand-signal-light', '--dsw-alias-toast-bg'],
    ['light', light, '--dsw-static-brand-signal-light', '--dsw-alias-toast-bg'],
  ] as const)('AC-1 keeps %s %s on %s at WCAG AA contrast', (_mode, theme, foreground, background) => {
    expect(contrast(theme, foreground, background)).toBeGreaterThanOrEqual(4.5)
  })

  it('AC-3 replaces the lime and forest brand tokens with shades of the signal red', () => {
    const brand = [...light.keys()].filter(name => name.startsWith('--dsw-static-brand-'))
    expect(brand.length).toBeGreaterThan(0)
    expect(sheet).not.toMatch(/--dsw-static-brand-(?:lime|forest|leaf|mint|slate|graphite|ivory|obsidian)/)
    for (const name of brand) {
      const [r, g, b] = resolve(light, name)
      expect(name.startsWith('--dsw-static-brand-signal'), name).toBe(true)
      expect(r, name).toBeGreaterThan(g)
      expect(r, name).toBeGreaterThan(b)
    }
  })
})

describe('restrained effects', () => {
  it.each(['design-platform.css', 'base.css', 'brand-font.css', 'onboarding.css'])('AC-7 keeps %s free of gradients, blur and shadows', (name) => {
    const css = readFileSync(new URL(`../src/styles/${name}`, import.meta.url), 'utf8')
    expect(css).not.toMatch(/gradient\(|blur\(|backdrop-filter|box-shadow/)
  })
})

describe('retired onboarding gradients (specs/client/0005 implementation step 5)', () => {
  it('AC-7 keeps the onboarding cards solid: no gradient, blur or sweep', () => {
    const css = readFileSync(new URL('../../ui-settings-account/src/client/DesktopOnboarding.module.css', import.meta.url), 'utf8')
    expect(css).not.toMatch(/gradient\(|backdrop-filter|box-shadow|borderSweep/)
    expect(css).toContain('border: 1px solid var(--dsw-alias-onboarding-accent);')
  })
})
