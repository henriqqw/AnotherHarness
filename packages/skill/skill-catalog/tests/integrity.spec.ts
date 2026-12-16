import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { catalogHarness, installFrom, scratch, skillText, sourceId, writeTree } from './harness.ts'

async function installedPair() {
  const folder = scratch('squid-skill-catalog-local-')
  writeTree(folder, {
    'tool/SKILL.md': skillText('tool', 'A tool.', 'Tool body.'), 'tool/ref/guide.md': 'Guide.\n',
    'other/SKILL.md': skillText('other'),
  })
  const harness = await catalogHarness({ config: { sources: [{ id: 'mine', kind: 'local', path: folder }] } })
  await harness.catalog.refresh({ sourceId: sourceId('mine') })
  await installFrom(harness.catalog, 'mine', 'tool')
  await installFrom(harness.catalog, 'mine', 'other')
  return { ...harness, managed: join(harness.root, 'installed', 'tool') }
}

describe('skill catalog integrity', () => {
  it('AC-9: a changed, added, or missing file or a link marks the skill modified with its paths and withholds it until the files match again', async () => {
    const { ctx, catalog, managed } = await installedPair()
    const changed = vi.fn()
    ctx.on('skill-catalog/changed', changed)
    writeFileSync(join(managed, 'SKILL.md'), skillText('tool', 'A tool.', 'Tool body, edited.'))
    writeFileSync(join(managed, 'added.md'), 'Added.\n')
    rmSync(join(managed, 'ref', 'guide.md'))
    mkdirSync(join(managed, 'junction-target'))
    symlinkSync(join(managed, 'junction-target'), join(managed, 'linked'), 'junction')
    const [other, tool] = await catalog.installed()
    expect(other).toMatchObject({ name: 'other', status: 'ok' })
    expect(tool).toMatchObject({ name: 'tool', status: 'modified', modifiedPaths: ['SKILL.md', 'added.md', 'linked', 'ref/guide.md'] })
    expect(changed).toHaveBeenCalled()
    expect((await ctx.skills.list()).map(skill => skill.name)).toEqual(['other'])
    expect(await catalog.setEnabled({ name: 'tool', enabled: true })).toMatchObject({ status: 'modified' })
    writeFileSync(join(managed, 'SKILL.md'), skillText('tool', 'A tool.', 'Tool body.'))
    rmSync(join(managed, 'added.md'))
    rmSync(join(managed, 'linked'))
    rmSync(join(managed, 'junction-target'), { recursive: true })
    writeTree(managed, { 'ref/guide.md': 'Guide.\n' })
    changed.mockClear()
    expect((await catalog.installed()).map(view => view.status)).toEqual(['ok', 'ok'])
    expect(changed).toHaveBeenCalledOnce()
    expect((await ctx.skills.get('tool'))?.content).toBe('Tool body.')
  })

  it('AC-9: an agent load of an edited skill is refused and the skill leaves the catalog', async () => {
    const { ctx, managed } = await installedPair()
    expect((await ctx.skills.list()).map(skill => skill.name)).toEqual(['other', 'tool'])
    const changes = vi.fn()
    ctx.on('skills/change', changes)
    writeFileSync(join(managed, 'ref', 'guide.md'), 'Guide!\n')
    expect(await ctx.skills.get('tool')).toBeUndefined()
    expect(changes).toHaveBeenCalled()
    expect((await ctx.skills.list()).map(skill => skill.name)).toEqual(['other'])
  })

  it('AC-9: a skill modified while the Host was down is withheld from the first catalog after start', async () => {
    const first = await installedPair()
    await first.stop()
    rmSync(first.managed, { recursive: true })
    const second = await catalogHarness({ pool: first.pool, root: first.root })
    expect((await second.ctx.skills.list()).map(skill => skill.name)).toEqual(['other'])
    const [, tool] = await second.catalog.installed()
    expect(tool).toMatchObject({ status: 'modified', modifiedPaths: ['SKILL.md', 'ref/guide.md'], sourceRemoved: true })
  })
})
