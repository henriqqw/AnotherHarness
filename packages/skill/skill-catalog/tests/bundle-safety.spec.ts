import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { isBundlePath, treeHashOf } from '../src/index.ts'
import {
  catalogHarness, failure, git, GIT_SUITE_TIMEOUT_MS, gitRepo, installFrom, MemoryMediaPool, scratch, seedLedger, skillText, sourceId,
  writeTree,
} from './harness.ts'

describe('skill catalog bundle safety', { timeout: GIT_SUITE_TIMEOUT_MS }, () => {
  it('AC-11: Git link and submodule entries make their bundles invalid, and preview and install refuse them', async () => {
    const repo = gitRepo({ 'linky/SKILL.md': skillText('linky'), 'subby/SKILL.md': skillText('subby'), 'fine/SKILL.md': skillText('fine') })
    const blob = git(repo.dir, 'hash-object', '-w', join('fine', 'SKILL.md')).trim()
    const head = git(repo.dir, 'rev-parse', 'HEAD').trim()
    git(repo.dir, 'update-index', '--add', '--cacheinfo', `120000,${blob},linky/link`)
    git(repo.dir, 'update-index', '--add', '--cacheinfo', `160000,${head},subby/module`)
    git(repo.dir, 'commit', '-q', '-m', 'special entries')
    const { catalog } = await catalogHarness({ config: { sources: [{ id: 'team', kind: 'git', url: repo.url }] } })
    const view = await catalog.refresh({ sourceId: sourceId('team') })
    expect(view.bundles.map(bundle => bundle.name)).toEqual(['fine'])
    expect(view.invalid).toEqual([
      { path: 'linky', name: 'linky', reason: 'symbolic-link' },
      { path: 'subby', name: 'subby', reason: 'submodule' },
    ])
    expect(await failure(catalog.preview({ sourceId: sourceId('team'), name: 'linky' }))).toEqual({
      code: 'skill-catalog/invalid-bundle', details: { sourceId: 'team', name: 'linky', reasons: ['symbolic-link'] },
    })
    expect((await failure(catalog.installSkill({ sourceId: sourceId('team'), name: 'subby', treeHash: '0'.repeat(64) }))).details)
      .toMatchObject({ reasons: ['submodule'] })
    expect(await catalog.installed()).toEqual([])
  })

  it('AC-11: a symbolic link or junction makes a bundle invalid, and discovery never follows one', async () => {
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, {
      'junc/SKILL.md': skillText('junc'), 'outside/secret.txt': 'secret\n', 'elsewhere/target/SKILL.md': skillText('target'),
      'loop/SKILL.md': skillText('looped'), 'dirskill/SKILL.md/inner.md': 'Inner.\n',
    })
    symlinkSync(join(folder, 'outside'), join(folder, 'junc', 'linked'), 'junction')
    mkdirSync(join(folder, 'linkskill'))
    symlinkSync(join(folder, 'outside'), join(folder, 'linkskill', 'SKILL.md'), 'junction')
    symlinkSync(join(folder, 'elsewhere'), join(folder, 'via-link'), 'junction')
    const { catalog } = await catalogHarness({ config: { sources: [{ id: 'mine', kind: 'local', path: folder }] } })
    const view = await catalog.refresh({ sourceId: sourceId('mine') })
    expect(view.bundles.map(bundle => bundle.path)).toEqual(['loop', 'elsewhere/target'])
    expect(view.invalid).toEqual([
      { path: 'dirskill', reason: 'frontmatter-missing' },
      { path: 'junc', name: 'junc', reason: 'symbolic-link' },
      { path: 'linkskill', reason: 'symbolic-link' },
    ])
    // The bundle changed to hold a link after the listing: preview reads it again and refuses it.
    symlinkSync(join(folder, 'outside'), join(folder, 'loop', 'linked'), 'junction')
    expect((await failure(catalog.preview({ sourceId: sourceId('mine'), name: 'looped' }))).details)
      .toMatchObject({ reasons: ['symbolic-link'] })
  })

  it('AC-11: bundles over maxFilesPerSkill or maxSkillBytes are listed as invalid', async () => {
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, {
      'many/SKILL.md': skillText('many'), 'many/a.md': 'a', 'many/sub/b.md': 'b',
      'big/SKILL.md': skillText('big'), 'big/data.txt': 'x'.repeat(200),
      'huge/SKILL.md': `${skillText('huge')}${'y'.repeat(200)}`,
      'ok/SKILL.md': skillText('ok'),
    })
    const { catalog } = await catalogHarness({ config: { maxFilesPerSkill: 2, maxSkillBytes: 120, sources: [{ id: 'mine', kind: 'local', path: folder }] } })
    const view = await catalog.refresh({ sourceId: sourceId('mine') })
    expect(view.bundles.map(bundle => bundle.name)).toEqual(['ok'])
    expect(view.invalid).toEqual([
      { path: 'big', name: 'big', reason: 'too-large' },
      { path: 'huge', reason: 'too-large' },
      { path: 'many', name: 'many', reason: 'too-many-files' },
    ])
  })

  it('AC-11: malformed names, ids, and paths in Remote requests are refused before any file access', async () => {
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, { 'tool/SKILL.md': skillText('tool'), 'tool/notes.md': 'notes\n' })
    const { catalog, root } = await catalogHarness({ config: { sources: [{ id: 'mine', kind: 'local', path: folder }] } })
    await catalog.refresh({ sourceId: sourceId('mine') })
    const badName = await failure(catalog.preview({ sourceId: sourceId('mine'), name: '../tool' }))
    expect(badName.code).toBe('gateway/bad-request')
    expect((await failure(catalog.refresh({ sourceId: sourceId('../mine') }))).code).toBe('gateway/bad-request')
    expect((await failure(catalog.removeSkill({ name: '..' }))).code).toBe('gateway/bad-request')
    for (const path of ['../SKILL.md', '/etc/passwd', 'C:\\Windows\\win.ini', 'tool\\SKILL.md', 'a//b', './SKILL.md', 'SKILL.md:stream', '']) {
      expect(await failure(catalog.view({ target: { kind: 'source', sourceId: sourceId('mine'), name: 'tool' }, path }))).toEqual({
        code: 'skill-catalog/path-outside-bundle', details: { path },
      })
    }
    expect((await failure(catalog.view({ target: { kind: 'source', sourceId: sourceId('mine'), name: 'tool' }, path: 'missing.md' }))).code)
      .toBe('skill-catalog/path-outside-bundle')
    expect(await failure(catalog.preview({ sourceId: sourceId('mine'), name: 'absent' }))).toEqual({
      code: 'skill-catalog/bundle-not-found', details: { sourceId: 'mine', name: 'absent' },
    })
    expect(await failure(catalog.preview({ sourceId: sourceId('other'), name: 'tool' }))).toEqual({
      code: 'skill-catalog/source-not-found', details: { sourceId: 'other' },
    })
    expect(await failure(catalog.setEnabled({ name: 'tool', enabled: false }))).toEqual({
      code: 'skill-catalog/skill-not-found', details: { name: 'tool' },
    })
    expect(readdirSync(join(root, 'installed'))).toEqual([])
    await installFrom(catalog, 'mine', 'tool')
    writeFileSync(join(root, 'installed', 'tool', 'added.md'), 'Added.\n')
    for (const path of ['missing.md', 'added.md', '../tool/SKILL.md']) {
      expect(await failure(catalog.view({ target: { kind: 'installed', name: 'tool' }, path }))).toEqual({
        code: 'skill-catalog/path-outside-bundle', details: { path },
      })
    }
    expect(isBundlePath('scripts/run.sh')).toBe(true)
  })

  it('AC-11: a ledger record with an invalid name, an unsafe path, or a mismatched key rejects opening the ledger', async () => {
    const files = [{ path: 'SKILL.md', bytes: 1, sha256: 'a'.repeat(64), executable: false }]
    const entry = {
      name: 'good', sourceId: 'mine', origin: { kind: 'local', path: '/skills' }, treeHash: treeHashOf(files), files,
      description: 'Good.', invocation: { modelInvocable: true, userInvocable: true }, installedAt: '2026-12-14T00:00:00.000Z', enabled: true,
    }
    const unsafe = [{ ...files[0]!, path: '../SKILL.md' }]
    const cases: Record<string, unknown>[] = [
      { Bad: { ...entry, name: 'Bad' } },
      { good: { ...entry, files: unsafe, treeHash: treeHashOf(unsafe) } },
      { good: { ...entry, treeHash: 'b'.repeat(64) } },
      { good: { ...entry, files: [{ ...files[0]!, path: 'notes.md' }] } },
      { good: { ...entry, files: [...files, ...files] } },
      { other: entry },
    ]
    for (const ledger of cases) {
      const pool = new MemoryMediaPool()
      await seedLedger(pool, ledger)
      await expect(catalogHarness({ pool })).rejects.toThrow()
    }
    // A key mismatch is reported even when closing the ledger fails.
    const pool = new MemoryMediaPool()
    await seedLedger(pool, { other: entry })
    const warn = vi.fn()
    await expect(catalogHarness({
      pool,
      before: (ctx) => {
        const open = ctx.storageDomain.open.bind(ctx.storageDomain)
        vi.spyOn(ctx.storageDomain, 'open').mockImplementation(async (spec) => {
          const domain = await open(spec)
          vi.spyOn(domain, 'close').mockRejectedValue(new Error('close failed'))
          return domain
        })
        vi.spyOn(ctx.logger, 'warn').mockImplementation(warn)
      },
    })).rejects.toThrow('ledger key "other" differs from skill name "good"')
    expect(warn.mock.calls.some(([message]) => String(message).includes('close failed'))).toBe(true)
  })
})
