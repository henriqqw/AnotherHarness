/** The retro identity fonts (specs/client/0005) remain self-contained in the packaged Web application. */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const WOFF2_SIGNATURE = 0x774f4632
const FAMILIES = [
  { family: 'JetBrains Mono', file: 'jetbrains-mono', license: 'JetBrainsMono-OFL.txt' },
  { family: 'Pixelify Sans', file: 'pixelify-sans', license: 'PixelifySans-OFL.txt' },
] as const
const WEIGHTS = [400, 500, 700] as const

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('offline brand fonts', () => {
  it.each(FAMILIES)('AC-5 ships local $family WOFF2 faces with their redistribution license', ({ family, file, license }) => {
    const css = read('../src/styles/brand-font.css')
    expect(css).toContain(`font-family: '${family}'`)
    expect(css).not.toMatch(/url\(https?:/)
    for (const weight of WEIGHTS) {
      expect(css).toContain(`url(./${file}-${String(weight)}.woff2)`)
      const font = readFileSync(new URL(`../src/styles/${file}-${String(weight)}.woff2`, import.meta.url))
      expect(font.readUInt32BE(0)).toBe(WOFF2_SIGNATURE)
    }
    expect(read(`../src/styles/${license}`)).toContain('SIL Open Font License, Version 1.1')
  })

  it('AC-5 copies every face and license into the package and both application builds', () => {
    const manifest = JSON.parse(read('../package.json')) as { files: string[]; exports: Record<string, unknown> }
    expect(manifest.files).toContain('lib/styles')
    expect(manifest.exports['./brand-font.css']).toBe('./lib/styles/brand-font.css')
    const packageCopy = read('../tsdown.config.ts')
    const desktop = read('../../../../apps/desktop/tsdown.config.ts')
    const web = read('../../../../apps/web/vite.config.ts')
    for (const { file, license } of FAMILIES) {
      expect(packageCopy).toContain(`${file}-*.woff2`)
      expect(packageCopy).toContain(license)
      for (const weight of WEIGHTS) expect(desktop).toContain(`'${file}-${String(weight)}.woff2'`)
      expect(desktop).toContain(`'${license}'`)
      expect(web).toContain(`'${license}'`)
    }
  })

  it('AC-5 selects Pixelify Sans as the brand family in the app and the Desktop welcome page', () => {
    expect(read('../src/styles/base.css')).toMatch(/--dsw-font-family-brand: 'Pixelify Sans',/)
    expect(read('../../../../apps/desktop/renderer/welcome.css')).toMatch(/--dsw-font-family-brand: 'Pixelify Sans',/)
  })
})

describe('UI text font', () => {
  it.each([
    ['text', '--squid-font-family-text-default'],
    ['code', '--squid-font-family-code-default'],
  ] as const)('AC-4 leads the default %s stack with JetBrains Mono and keeps CJK fallbacks', (_role, property) => {
    const base = read('../src/styles/base.css')
    const stack = new RegExp(`${property}: ([^;]+);`).exec(base)![1]!.replace(/\s+/g, ' ')
    expect(stack.startsWith("'JetBrains Mono',")).toBe(true)
    expect(stack).toContain("'PingFang SC'")
    expect(stack).toContain("'Microsoft YaHei'")
  })

  it('AC-4 keeps user-selected text and code fonts ahead of the built-in stacks', () => {
    const base = read('../src/styles/base.css')
    expect(base).toContain('--dsw-font-family: var(--squid-font-family-text, var(--squid-font-family-text-default))')
    expect(base).toContain('--ds-font-family-code: var(--squid-font-family-code, var(--squid-font-family-code-default))')
  })
})
