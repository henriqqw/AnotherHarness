// @vitest-environment jsdom
/** Provider glyphs: bundled marks, stable monograms, and stored icons, all without a request (spec client/0004 AC-16). */
import { cleanup, render } from '@testing-library/react'
import { siAnthropic, siMoonshotai, siXiaomi } from 'simple-icons'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProviderGlyph, providerMark, providerMonogram } from '../src/index.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('ProviderGlyph (AC-16)', () => {
  it('AC-16 renders a known route mark in currentColor', () => {
    const { container } = render(<ProviderGlyph provider="anthropic" />)
    const path = container.querySelector('[data-provider-glyph="mark"] path')
    expect(path?.getAttribute('d')).toBe(siAnthropic.path)
    expect(path?.getAttribute('fill')).toBe('currentColor')
  })

  it('AC-16 matches a route family and a well-known API host', () => {
    expect(providerMark('xiaomi-token-plan-cn')).toBe(siXiaomi)
    expect(providerMark('my-gateway', 'https://api.moonshot.ai/v1')).toBe(siMoonshotai)
    expect(providerMark('my-gateway', 'https://evil-moonshot.ai/v1')).toBeUndefined()
    expect(providerMark('my-gateway', 'not a url')).toBeUndefined()
    expect(providerMark('my-gateway')).toBeUndefined()
  })

  it('AC-16 renders a monogram whose letters and color are stable for the id', () => {
    const first = render(<ProviderGlyph provider="acme-gateway" />).container.innerHTML
    cleanup()
    const second = render(<ProviderGlyph provider="acme-gateway" />).container
    expect(second.innerHTML).toBe(first)
    expect(second.querySelector('[data-provider-glyph="monogram"]')?.getAttribute('data-letters')).toBe('AG')
    expect(second.textContent).toBe('')
    expect(providerMonogram('openai')).toEqual({ letters: 'OP', tone: providerMonogram('openai').tone })
    expect(providerMonogram('xai').letters).toBe('XA')
    expect(providerMonogram('openai').tone).toBeGreaterThanOrEqual(0)
    expect(providerMonogram('openai').tone).toBeLessThan(8)
    expect(providerMonogram('groq').tone).not.toBe(providerMonogram('openai').tone)
  })

  it('AC-16 renders a stored icon through img and ignores anything that is not a data image', () => {
    const icon = 'data:image/png;base64,iVBORw0KGgo='
    const stored = render(<ProviderGlyph provider="acme-gateway" icon={icon} size={20} />).container
    const image = stored.querySelector('img')
    expect(image?.getAttribute('src')).toBe(icon)
    expect(image?.getAttribute('width')).toBe('20')
    cleanup()
    const remote = render(<ProviderGlyph provider="acme-gateway" icon="https://acme.example/favicon.ico" />).container
    expect(remote.querySelector('img')).toBeNull()
    expect(remote.querySelector('[data-provider-glyph="monogram"]')?.getAttribute('data-letters')).toBe('AG')
  })

  it('AC-16 sends no network request while rendering', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const { container } = render(
      <>
        <ProviderGlyph provider="anthropic" />
        <ProviderGlyph provider="acme-gateway" />
        <ProviderGlyph provider="acme-gateway" icon="data:image/svg+xml;base64,PHN2Zy8+" />
      </>,
    )
    expect(fetch).not.toHaveBeenCalled()
    for (const element of container.querySelectorAll('[src], [href]')) {
      expect(element.getAttribute('src') ?? element.getAttribute('href')).toMatch(/^data:/)
    }
  })
})
