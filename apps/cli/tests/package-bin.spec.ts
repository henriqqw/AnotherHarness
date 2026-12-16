import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  readonly name: string
  readonly bin: Record<string, string>
}

describe('CLI package command (AC-9)', () => {
  it('publishes only the squid command', () => {
    expect(manifest.name).toBe('@squidharness/squid')
    expect(Object.keys(manifest.bin)).toEqual(['squid'])
  })
})
