/** Motion tokens and their reduced-motion collapse (specs/client/0006). */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const base = readFileSync(new URL('../src/styles/base.css', import.meta.url), 'utf8')

describe('motion tokens', () => {
  it('AC-7 defines the motion scale and aliases the upstream variables to it', () => {
    expect(base).toContain('--squid-motion-fast: 120ms;')
    expect(base).toContain('--squid-motion-base: 180ms;')
    expect(base).toContain('--squid-motion-slow: 260ms;')
    expect(base).toContain('--squid-ease-out: cubic-bezier(0.2, 0, 0, 1);')
    expect(base).toContain('--ds-transition-duration: var(--squid-motion-base);')
    expect(base).toContain('--ds-transition-duration-fast: var(--squid-motion-fast);')
    expect(base).toContain('--ds-transition-duration-slow: var(--squid-motion-slow);')
    expect(base).toContain('--ds-ease-in-out: var(--squid-ease-out);')
  })

  it('AC-7 collapses every motion token to 0ms under reduced motion', () => {
    const reduced = base.slice(base.indexOf('@media (prefers-reduced-motion: reduce)'))
    for (const token of ['--squid-motion-fast', '--squid-motion-base', '--squid-motion-slow']) expect(reduced).toContain(`${token}: 0ms;`)
  })
})
