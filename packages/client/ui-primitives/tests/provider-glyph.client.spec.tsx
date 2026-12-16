// @vitest-environment jsdom
/** Provider glyphs: bundled marks, monograms, and stored site icons (spec client/0004 AC-16). */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render } from '@testing-library/react'
import { siAnthropic, siCloudflare, siDeepseek, siGooglecloud, siQwen } from 'simple-icons'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProviderGlyph, providerMonogram, providerSwatch } from '../src/index.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const ICO = 'data:image/x-icon;base64,AAABAAEAEBA='
const SVG = 'data:image/svg+xml;base64,PHN2Zy8+'

function glyph(props: Parameters<typeof ProviderGlyph>[0]): HTMLElement {
  const { container } = render(<ProviderGlyph {...props} />)
  return container.firstElementChild as HTMLElement
}

function relativeLuminance(hex: string): number {
  const channel = (offset: number): number => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

describe('ProviderGlyph', () => {
  it('AC-16: a known route renders its bundled simple-icons mark in currentColor', () => {
    const element = glyph({ provider: 'anthropic', size: 24 })
    expect(element.tagName.toLowerCase()).toBe('svg')
    expect(element.dataset['providerGlyph']).toBe('mark')
    expect(element.getAttribute('aria-hidden')).toBe('true')
    expect(element.getAttribute('width')).toBe('24')
    const path = element.querySelector('path')
    expect(path?.getAttribute('d')).toBe(siAnthropic.path)
    expect(path?.getAttribute('fill')).toBe('currentColor')
    for (const route of ['deepseek-official', 'deepseek-account', 'deepseek']) {
      cleanup()
      expect(glyph({ provider: route }).querySelector('path')?.getAttribute('d')).toBe(siDeepseek.path)
    }
  })

  it('AC-16: route families match by prefix and an exact id wins over a prefix', () => {
    expect(glyph({ provider: 'qwen-token-plan-cn' }).querySelector('path')?.getAttribute('d')).toBe(siQwen.path)
    cleanup()
    expect(glyph({ provider: 'cloudflare-workers-ai' }).querySelector('path')?.getAttribute('d')).toBe(siCloudflare.path)
    cleanup()
    expect(glyph({ provider: 'google-vertex' }).querySelector('path')?.getAttribute('d')).toBe(siGooglecloud.path)
  })

  it('AC-16: an unknown route on a well-known API host takes that host\'s mark, longest suffix first', () => {
    expect(glyph({ provider: 'my-gateway', baseURL: 'https://api.deepseek.com/anthropic' })
      .querySelector('path')?.getAttribute('d')).toBe(siDeepseek.path)
    cleanup()
    expect(glyph({ provider: 'my-qwen', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1' })
      .querySelector('path')?.getAttribute('d')).toBe(siQwen.path)
    cleanup()
    const unknownHost = glyph({ provider: 'acme', baseURL: 'https://llm.example.test/v1' })
    expect(unknownHost.dataset['providerGlyph']).toBe('monogram')
    cleanup()
    expect(glyph({ provider: 'acme', baseURL: 'not a url' }).dataset['providerGlyph']).toBe('monogram')
  })

  it('AC-16: a provider without a mark shows a monogram whose letters and color are stable for its id', () => {
    const first = glyph({ provider: 'openai', size: 20 })
    expect(first.tagName.toLowerCase()).toBe('span')
    expect(first.dataset['providerGlyph']).toBe('monogram')
    expect(first.getAttribute('aria-hidden')).toBe('true')
    expect(first.textContent).toBe('O')
    expect(first.style.width).toBe('20px')
    const swatch = first.className
    expect(swatch).toMatch(/swatch/u)
    cleanup()
    expect(glyph({ provider: 'openai', size: 20 }).className).toBe(swatch)
    expect(providerSwatch('openai')).toBe(providerSwatch('openai'))
    const swatches = new Set(['openai', 'xai', 'groq', 'zai', 'cerebras', 'together', 'fireworks', 'baseten']
      .map(providerSwatch))
    expect(swatches.size).toBeGreaterThan(1)
    for (const swatchIndex of swatches) {
      expect(swatchIndex).toBeGreaterThanOrEqual(0)
      expect(swatchIndex).toBeLessThan(8)
    }
    cleanup()
    expect(glyph({ provider: 'zai-coding-cn', size: 30 }).style.fontSize).toBe('13px')
  })

  it('AC-16: monogram letters follow the documented rule', () => {
    expect(providerMonogram('openai')).toBe('O')
    expect(providerMonogram('x-ai')).toBe('X')
    expect(providerMonogram('xai')).toBe('X')
    expect(providerMonogram('together-ai')).toBe('T')
    expect(providerMonogram('zai-coding-cn')).toBe('ZC')
    expect(providerMonogram('ai')).toBe('A')
    expect(providerMonogram('--')).toBe('-')
    expect(providerMonogram('')).toBe('?')
  })

  it('AC-16: every monogram swatch keeps white letters at 4.5:1 or more', () => {
    const stylesheet = readFileSync(resolve('packages/client/ui-primitives/src/settings-page/ProviderGlyph.module.css'), 'utf8')
    const fills = [...stylesheet.matchAll(/\.swatch(\d) \{ background: (#[0-9a-f]{6}); \}/gu)]
    expect(fills.map(match => match[1])).toEqual(['0', '1', '2', '3', '4', '5', '6', '7'])
    for (const [, , fill] of fills) {
      expect((1.05) / (relativeLuminance(fill as string) + 0.05)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('AC-16: a stored PNG, ICO, or SVG data URI renders through <img> ahead of the bundled mark', () => {
    for (const icon of [PNG, ICO, SVG]) {
      const element = glyph({ provider: 'anthropic', icon, size: 16 })
      expect(element.tagName.toLowerCase()).toBe('img')
      expect(element.getAttribute('src')).toBe(icon)
      expect(element.getAttribute('alt')).toBe('')
      expect(element.getAttribute('aria-hidden')).toBe('true')
      expect(element.getAttribute('width')).toBe('16')
      expect(element.dataset['providerGlyph']).toBe('icon')
      cleanup()
    }
  })

  it('AC-16: any other icon value is ignored and rendering sends no request', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const ignored = [
      'https://example.test/favicon.ico',
      '//example.test/favicon.ico',
      'data:text/html;base64,PGh0bWw+',
      'data:image/svg+xml,<svg onload="x()"/>',
      'javascript:alert(1)',
    ]
    for (const icon of ignored) {
      const { container } = render(<ProviderGlyph provider="anthropic" icon={icon} />)
      expect(container.querySelector('img')).toBeNull()
      expect(container.innerHTML).not.toContain('example.test')
      cleanup()
    }
    const { container } = render(<>
      <ProviderGlyph provider="openai" />
      <ProviderGlyph provider="anthropic" />
      <ProviderGlyph provider="acme" baseURL="https://api.anthropic.com" icon={PNG} />
    </>)
    expect(container.querySelectorAll('[src]:not([src^="data:image/png;base64,"]), [href], [srcset]')).toHaveLength(0)
    expect(fetch).not.toHaveBeenCalled()
  })
})
