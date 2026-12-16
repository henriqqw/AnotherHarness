import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { SkillCandidate } from '@squidharness/squid-skill'
import { treeHashOf } from '../src/index.ts'
import {
  captureProviders, catalogHarness, installFrom, MemoryMediaPool, scratch, seedLedger, skillText, sourceId, writeTree,
} from './harness.ts'

async function installedTool() {
  const folder = scratch('squid-skill-catalog-local-')
  writeTree(folder, { 'tool/SKILL.md': skillText('tool', 'A tool.', 'Tool body.') })
  let providers: ReturnType<typeof captureProviders> = []
  const harness = await catalogHarness({
    before: (ctx) => { providers = captureProviders(ctx) },
    config: { sources: [{ id: 'mine', kind: 'local', path: folder }] },
  })
  await harness.catalog.refresh({ sourceId: sourceId('mine') })
  await installFrom(harness.catalog, 'mine', 'tool')
  return { ...harness, provider: providers[0]!, folder }
}

describe('skill catalog provider', () => {
  it('AC-6: disabling withholds the skill from list and get while its files and ledger entry stay; enabling restores it', async () => {
    const { ctx, catalog, root } = await installedTool()
    const changes = vi.fn()
    ctx.on('skills/change', changes)
    const [summary] = await ctx.skills.list()
    expect(summary).toMatchObject({ name: 'tool', provider: 'catalog', source: 'catalog' })
    const disabled = await catalog.setEnabled({ name: 'tool', enabled: false })
    expect(disabled).toMatchObject({ enabled: false, status: 'ok' })
    expect(changes).toHaveBeenCalled()
    expect(await ctx.skills.list()).toEqual([])
    expect(await ctx.skills.get('tool')).toBeUndefined()
    expect(existsSync(join(root, 'installed', 'tool', 'SKILL.md'))).toBe(true)
    expect(await catalog.installed()).toMatchObject([{ name: 'tool', enabled: false }])
    await catalog.setEnabled({ name: 'tool', enabled: true })
    expect((await ctx.skills.list()).map(skill => skill.name)).toEqual(['tool'])
    expect((await ctx.skills.get('tool'))?.content).toBe('Tool body.')
  })

  it('AC-6: the provider returns nothing for a skill disabled or removed after it was listed', async () => {
    const { catalog, provider } = await installedTool()
    const [candidate] = await provider.list({}) as SkillCandidate[]
    expect(candidate).toMatchObject({ name: 'tool', rank: 450, locator: 'tool' })
    await catalog.setEnabled({ name: 'tool', enabled: false })
    expect(await provider.get(candidate!, {})).toBeUndefined()
    await catalog.removeSkill({ name: 'tool' })
    expect(await provider.get(candidate!, {})).toBeUndefined()
  })

  it('AC-6: a ledger SKILL.md whose verified bytes carry no frontmatter is withheld', async () => {
    const root = join(scratch('squid-skill-catalog-root-'), 'catalog')
    const text = 'No frontmatter.\n'
    writeTree(join(root, 'installed', 'odd'), { 'SKILL.md': text })
    const files = [{ path: 'SKILL.md', bytes: text.length, sha256: createHash('sha256').update(text).digest('hex'), executable: false }]
    const pool = new MemoryMediaPool()
    await seedLedger(pool, { odd: {
      name: 'odd', sourceId: 'mine', origin: { kind: 'local', path: root }, treeHash: treeHashOf(files), files,
      description: 'Odd.', invocation: { modelInvocable: true, userInvocable: true }, installedAt: '2026-12-14T00:00:00.000Z', enabled: true,
    } })
    const { ctx } = await catalogHarness({ pool, root })
    expect((await ctx.skills.list()).map(skill => skill.name)).toEqual(['odd'])
    expect(await ctx.skills.get('odd')).toBeUndefined()
  })

  it('AC-6: a failing skill-catalog/changed listener is contained and logged', async () => {
    const { ctx, catalog } = await installedTool()
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => undefined)
    ctx.on('skill-catalog/changed', () => { throw new Error('listener broke') })
    await expect(catalog.setEnabled({ name: 'tool', enabled: false })).resolves.toMatchObject({ enabled: false })
    expect(warn.mock.calls.some(([message]) => String(message).includes('listener broke'))).toBe(true)
  })
})
