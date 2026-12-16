/**
 * Shared radius choices cover controls and cards; small drawing details retain
 * their geometry. The retro identity (specs/client/0005 AC-6, AC-10) has no
 * round shapes: full-round pills, dots and circles take the square scale too.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { packageStylesheets, parseRules, varReferences } from './stylesheet-scan.ts'

const base = readFileSync(fileURLToPath(new URL('../src/styles/base.css', import.meta.url)), 'utf8')
const tokens = new Set(parseRules(base).flatMap(rule => rule.declarations)
  .filter(([name]) => name.startsWith('--dsw-radius-')).map(([name]) => name))
// Navigation markers and the 10px switch track are drawings, not control containers.
const drawings = new Map([
  ['client/ui-chat/src/client/chat/TurnNavigator.module.css', '.mark'],
  ['client/ui-trajectory/src/client/TrajectoryToolbar.module.css', '.controlTrack'],
])

/**
 * Find component radii that bypass the theme, round a shape fully, or reference an absent radius token.
 * @param css - Component stylesheet text.
 * @returns Selector and declaration pairs that need a shared token.
 */
function unscaledRadii(css: string): string[] {
  return parseRules(css).flatMap(rule => rule.declarations
    .filter(([property]) => /^border(?:-[\w-]+)?-radius$/.test(property) || /^--dsl-.*radius$/.test(property))
    .filter(([, value]) => [...value.matchAll(/\b(\d+(?:\.\d+)?)px\b/g)]
      .some(([, number]) => Number(number) > 4)
      || /\b\d+(?:\.\d+)?%/.test(value)
      || varReferences(value).some(name => name.startsWith('--dsw-radius-') && !tokens.has(name)))
    .map(([property, value]) => `${rule.selectors.join(', ')}: ${property}: ${value}`))
}

describe('retro radius tokens', () => {
  it('AC-6 keeps every shared radius token at 8px or less', () => {
    const values = parseRules(base).flatMap(rule => rule.declarations)
      .filter(([name]) => name.startsWith('--dsw-radius-'))
    expect(values.length).toBeGreaterThan(0)
    for (const [name, value] of values) expect(Number.parseFloat(value), name).toBeLessThanOrEqual(8)
  })
})

describe('component radius scale', () => {
  it('rejects local radii, full-round shapes and misspelled tokens while accepting drawing details', () => {
    expect(unscaledRadii('.button { border-radius: 14px; }')).toHaveLength(1)
    expect(unscaledRadii('.card { border-top-left-radius: 18px; }')).toHaveLength(1)
    expect(unscaledRadii('.card { --dsl-code-block-border-radius: 12px; }')).toHaveLength(1)
    expect(unscaledRadii('.card { border-radius: var(--dsw-radius-missing); }')).toHaveLength(1)
    expect(unscaledRadii('.card { border-radius: var(--dsw-radius-xl); }')).toEqual([])
    expect(unscaledRadii('.dot { border-radius: 2px; } .square { border-radius: 0; }')).toEqual([])
    expect(unscaledRadii('.circle { border-radius: 50%; }')).toHaveLength(1)
    expect(unscaledRadii('.pill { border-radius: 999px; }')).toHaveLength(1)
  })

  it('keeps client and experimental component radii on the shared scale', () => {
    const failures = Object.fromEntries(packageStylesheets()
      .filter(file => (file.includes('/packages/client/') && file.includes('/src/') && !file.includes('/ui-theme/src/styles/'))
        || (file.includes('/packages/experimental/') && file.includes('/src/client/')))
      .map((file): [string, string[]] => {
        const drawing = [...drawings].find(([suffix]) => file.endsWith(suffix))?.[1]
        const radii = unscaledRadii(readFileSync(file, 'utf8'))
          .filter(failure => drawing === undefined || !failure.startsWith(`${drawing}:`))
        return [file.slice(file.indexOf('/packages/') + '/packages/'.length), radii]
      }).filter(([, radii]) => radii.length > 0))
    expect(failures).toEqual({})
  })
})
