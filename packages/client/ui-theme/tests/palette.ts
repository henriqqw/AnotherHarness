/**
 * Shared helpers for palette-contract specs: read the theme sheets as the two
 * palettes a page resolves, and compute WCAG contrast from the token values.
 */
import { readFileSync } from 'node:fs'

/** An opaque sRGB color, one 0-255 integer per channel. */
export type Rgb = [number, number, number]

/** Custom properties in effect for one palette, by name. */
export type Palette = ReadonlyMap<string, string>

/**
 * Collect the custom properties declared by each top-level rule for one selector, in source order.
 * @param sheet - stylesheet text.
 * @param selector - exact rule selector.
 * @returns one declaration map per matching rule.
 */
export function declarations(sheet: string, selector: string): Map<string, string>[] {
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

/** The design-platform palette sheet. */
export const designPlatformSheet = readFileSync(new URL('../src/styles/design-platform.css', import.meta.url), 'utf8')

/** The base sheet: shared scales on `:root` and palette-relative aliases on `body`. */
export const baseSheet = readFileSync(new URL('../src/styles/base.css', import.meta.url), 'utf8')

const [lightStatic, lightAlias] = declarations(designPlatformSheet, 'body')
const [darkStatic, darkAlias] = declarations(designPlatformSheet, 'body[data-ds-dark-theme]')
const [baseAliases] = declarations(baseSheet, 'body')

/** The light palette: design-platform `body` rules plus the base sheet's palette-relative aliases. */
export const light: Palette = new Map([...lightStatic!, ...lightAlias!, ...baseAliases!])

/** The dark palette: its rules match `body` too, so they layer over the light declarations. */
export const dark: Palette = new Map([...light, ...darkStatic!, ...darkAlias!])

/**
 * Resolve a custom property to an sRGB triple through `var()` references.
 * @param theme - declarations in effect.
 * @param name - custom property name.
 * @returns the red, green and blue channels.
 */
export function resolve(theme: Palette, name: string): Rgb {
  const value = theme.get(name)
  if (value === undefined) throw new Error(`${name} is not declared`)
  const reference = /^var\((--[\w-]+)\)$/.exec(value)
  if (reference) return resolve(theme, reference[1]!)
  const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value)
  if (!rgb) throw new Error(`${name} is not an opaque rgb() color: ${value}`)
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
}

/**
 * Format a color as uppercase hex.
 * @param color - sRGB channels.
 * @returns `#RRGGBB`.
 */
export function hex(color: Rgb): string {
  return `#${color.map(channel => channel.toString(16).padStart(2, '0')).join('')}`.toUpperCase()
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((channel) => {
    const value = channel / 255
    return value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/**
 * WCAG contrast ratio between two tokens of one palette.
 * @param theme - declarations in effect.
 * @param foreground - text token.
 * @param background - surface token.
 * @returns the ratio, from 1 to 21.
 */
export function contrast(theme: Palette, foreground: string, background: string): number {
  const levels = [luminance(resolve(theme, foreground)), luminance(resolve(theme, background))]
  const [high, low] = levels.sort((a, b) => b - a) as [number, number]
  return (high + 0.05) / (low + 0.05)
}
