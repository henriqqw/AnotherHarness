import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { publishDirectory } from '../src/index.ts'
import { scratch } from './harness.ts'

function directory(path: string, text: string): string {
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'SKILL.md'), text)
  return path
}

const ledgerFailure = async (): Promise<never> => { throw new Error('ledger write failed') }

describe('managed copy publishing', () => {
  it('AC-5: an update replaces the managed copy and deletes the previous one', async () => {
    const root = scratch('squid-skill-catalog-publish-')
    const target = directory(join(root, 'installed'), 'old')
    await publishDirectory(directory(join(root, 'staging'), 'new'), target, join(root, 'aside'), async () => {})
    expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe('new')
    expect(existsSync(join(root, 'aside'))).toBe(false)
    expect(existsSync(join(root, 'staging'))).toBe(false)
  })

  it('AC-5: an update whose ledger write fails restores the previous copy', async () => {
    const root = scratch('squid-skill-catalog-publish-')
    const target = directory(join(root, 'installed'), 'old')
    await expect(publishDirectory(directory(join(root, 'staging'), 'new'), target, join(root, 'aside'), ledgerFailure))
      .rejects.toThrow('ledger write failed')
    expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe('old')
    expect(existsSync(join(root, 'aside'))).toBe(false)
  })

  it('AC-5: a first install whose ledger write fails leaves no managed copy', async () => {
    const root = scratch('squid-skill-catalog-publish-')
    await expect(publishDirectory(directory(join(root, 'staging'), 'new'), join(root, 'installed'), join(root, 'aside'), ledgerFailure))
      .rejects.toThrow('ledger write failed')
    expect(existsSync(join(root, 'installed'))).toBe(false)
  })

  it('AC-5: a staging directory that cannot move into place keeps the previous copy and writes no ledger entry', async () => {
    const root = scratch('squid-skill-catalog-publish-')
    const target = directory(join(root, 'installed'), 'old')
    let committed = false
    await expect(publishDirectory(join(root, 'missing'), target, join(root, 'aside'), async () => { committed = true })).rejects.toThrow()
    expect(committed).toBe(false)
    expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe('old')
  })
})
