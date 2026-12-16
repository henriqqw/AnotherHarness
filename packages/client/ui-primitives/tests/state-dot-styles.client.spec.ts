/**
 * StateDot's palette as CSS text. jsdom has no layout and CSS Modules resolve
 * to class-name maps in the component suites, so the only place the per-state
 * colors can be read is the stylesheet itself: a state whose rule is missing
 * renders on the inherited color instead of its own, which no render assertion
 * would catch.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/StateDot.module.css', import.meta.url)), 'utf8')

describe('StateDot.module.css', () => {
  it.each(['done', 'warning', 'error', 'idle'] as const)('gives the %s state its own color rule', (state) => {
    expect(css).toContain(`.dot[data-state='${state}']`)
  })

  it('AC-13 paints solid states as their glyph, without a halo or a colored core', () => {
    expect(css).toMatch(/\.dot::before \{\s*content: attr\(data-glyph\);\s*\}/)
    expect(css).not.toContain('.dot::after')
    expect(css).not.toMatch(/\.dot[^{]*\{[^}]*background:/)
  })

  it('uses success green for done', () => {
    expect(css).toMatch(/\.dot\[data-state='done'\][^{]*\{[^}]*--dsw-alias-state-success-primary/su)
  })

  it('uses the neutral state token for idle', () => {
    expect(css).toMatch(/\.dot\[data-state='idle'\][^{]*\{[^}]*--dsw-alias-state-idle-primary/su)
  })

  it('keeps ongoing on the braille spinner rather than a solid-dot rule', () => {
    expect(css).not.toContain(".dot[data-state='ongoing']")
    expect(css).toMatch(/\.spinner\s*\{[^}]*--ds-font-family-code/su)
    expect(css).not.toMatch(/\.spinner\s*\{[^}]*animation:/su)
  })

  it('keeps every state shape square', () => {
    expect(css).not.toMatch(/border-radius: (?:50%|9{3}px)/)
  })
})
