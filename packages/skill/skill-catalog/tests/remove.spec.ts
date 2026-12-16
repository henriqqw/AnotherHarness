import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { catalogHarness, failure, installFrom, scratch, skillText, sourceId, writeTree } from './harness.ts'

/** Hash every file under a directory, keyed by relative path. */
function fingerprint(dir: string): Record<string, string> {
  const result: Record<string, string> = {}
  const visit = (current: string): void => {
    for (const name of readdirSync(current)) {
      const path = join(current, name)
      if (statSync(path).isDirectory()) visit(path)
      else result[relative(dir, path)] = createHash('sha256').update(readFileSync(path)).digest('hex')
    }
  }
  visit(dir)
  return result
}

describe('skill catalog remove', () => {
  it('AC-7: remove deletes only the managed copy and the ledger entry', async () => {
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, { 'keep/SKILL.md': skillText('keep'), 'drop/SKILL.md': skillText('drop'), 'drop/run.sh': 'echo\n' })
    const authoring = scratch('squid-skill-catalog-authoring-')
    writeTree(authoring, { 'drop/SKILL.md': skillText('drop', 'The user wrote this.') })
    const { catalog, root, ctx } = await catalogHarness({ config: { sources: [{ id: 'mine', kind: 'local', path: folder }] } })
    await catalog.refresh({ sourceId: sourceId('mine') })
    await installFrom(catalog, 'mine', 'keep')
    await installFrom(catalog, 'mine', 'drop')
    const before = { source: fingerprint(folder), authoring: fingerprint(authoring), keep: fingerprint(join(root, 'installed', 'keep')) }
    expect(await catalog.removeSkill({ name: 'drop' })).toEqual({ removed: true })
    expect(existsSync(join(root, 'installed', 'drop'))).toBe(false)
    expect({ source: fingerprint(folder), authoring: fingerprint(authoring), keep: fingerprint(join(root, 'installed', 'keep')) }).toEqual(before)
    expect((await catalog.installed()).map(entry => entry.name)).toEqual(['keep'])
    expect((await ctx.skills.list()).map(skill => skill.name)).toEqual(['keep'])
    expect((await catalog.sources())[0]!.bundles.map(bundle => [bundle.name, bundle.state])).toEqual([['drop', 'absent'], ['keep', 'installed']])
    expect(await failure(catalog.removeSkill({ name: 'drop' }))).toEqual({ code: 'skill-catalog/skill-not-found', details: { name: 'drop' } })
  })

  it('AC-7: a skill removed while the installed list is read is left out of it', async () => {
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, { 'keep/SKILL.md': skillText('keep'), 'drop/SKILL.md': skillText('drop') })
    const { catalog } = await catalogHarness({ config: { sources: [{ id: 'mine', kind: 'local', path: folder }] } })
    await catalog.refresh({ sourceId: sourceId('mine') })
    await installFrom(catalog, 'mine', 'keep')
    await installFrom(catalog, 'mine', 'drop')
    const [views] = await Promise.all([catalog.installed(), catalog.removeSkill({ name: 'drop' })])
    expect(views.map(view => view.name)).toEqual(['keep'])
  })

  it('AC-7: a managed directory replaced by a junction is unlinked without touching its target, and a missing one is skipped', async () => {
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, { 'linked/SKILL.md': skillText('linked'), 'missing/SKILL.md': skillText('missing') })
    const target = scratch('squid-skill-catalog-target-')
    writeTree(target, { 'SKILL.md': skillText('linked'), 'precious.txt': 'keep me\n' })
    const untouched = fingerprint(target)
    const { catalog, root } = await catalogHarness({ config: { sources: [{ id: 'mine', kind: 'local', path: folder }] } })
    await catalog.refresh({ sourceId: sourceId('mine') })
    await installFrom(catalog, 'mine', 'linked')
    await installFrom(catalog, 'mine', 'missing')
    const managed = join(root, 'installed', 'linked')
    renameSync(managed, `${managed}-moved`)
    symlinkSync(target, managed, 'junction')
    rmSync(join(root, 'installed', 'missing'), { recursive: true })
    await catalog.removeSkill({ name: 'linked' })
    await catalog.removeSkill({ name: 'missing' })
    expect(fingerprint(target)).toEqual(untouched)
    expect(readdirSync(join(root, 'installed')).sort()).toEqual(['linked-moved'])
    expect(await catalog.installed()).toEqual([])
  })
})
