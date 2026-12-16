import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { treeHashOf } from '../src/index.ts'
import {
  catalogHarness, commitAll, failure, git, GIT_SUITE_TIMEOUT_MS, gitRepo, scratch, skillText, sourceId, writeTree,
} from './harness.ts'

const sha = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')

describe('skill catalog install', { timeout: GIT_SUITE_TIMEOUT_MS }, () => {
  it('AC-4: the review lists every file with size and SHA-256, flags scripts, opens text, and installs nothing before confirmation', async () => {
    const repo = gitRepo({
      'skills/review-pr/SKILL.md': skillText('review-pr', 'Review a pull request.'),
      'skills/review-pr/scripts/check.sh': '#!/bin/sh\necho ok\n',
      'skills/review-pr/notes.txt': 'plain notes\n',
      'skills/review-pr/logo.bin': Buffer.from([0x89, 0x50, 0x00, 0x01]),
      'skills/review-pr/latin1.txt': Buffer.from('caf\u00e9\n', 'latin1'),
    })
    const { catalog, root, ctx } = await catalogHarness({ config: { sources: [{ id: 'team', kind: 'git', url: repo.url }] } })
    await catalog.refresh({ sourceId: sourceId('team') })
    const review = await catalog.preview({ sourceId: sourceId('team'), name: 'review-pr' })
    expect(review.commit).toMatch(/^[0-9a-f]{40}$/)
    expect(review.files.map(file => file.path)).toEqual(['SKILL.md', 'latin1.txt', 'logo.bin', 'notes.txt', 'scripts/check.sh'])
    for (const file of review.files) {
      const data = readFileSync(join(root, 'sources', 'team', 'skills', 'review-pr', ...file.path.split('/')))
      expect(file).toMatchObject({ bytes: data.length, sha256: sha(data) })
    }
    expect(review.files.find(file => file.path === 'scripts/check.sh')).toMatchObject({ script: true, binary: false })
    expect(review.files.find(file => file.path === 'logo.bin')).toMatchObject({ binary: true, script: true })
    expect(review.files.find(file => file.path === 'notes.txt')).toMatchObject({ script: false, binary: false })
    // Bytes that are not UTF-8 count as binary even without a NUL byte.
    expect(review.files.find(file => file.path === 'latin1.txt')).toMatchObject({ script: false, binary: true })
    expect(review.treeHash).toBe(treeHashOf(review.files))
    const text = await catalog.view({ target: { kind: 'source', sourceId: sourceId('team'), name: 'review-pr' }, path: 'notes.txt' })
    // The user's Git decides line endings at checkout, so the clone's bytes are the reviewed bytes.
    const notes = readFileSync(join(root, 'sources', 'team', 'skills', 'review-pr', 'notes.txt'), 'utf8')
    expect(text).toMatchObject({ path: 'notes.txt', binary: false, text: notes })
    expect(notes.trimEnd()).toBe('plain notes')
    const binary = await catalog.view({ target: { kind: 'source', sourceId: sourceId('team'), name: 'review-pr' }, path: 'logo.bin' })
    expect(binary).toMatchObject({ binary: true })
    expect('text' in binary).toBe(false)
    expect(readdirSync(join(root, 'installed'))).toEqual([])
    expect(await ctx.skills.list()).toEqual([])
  })

  it('AC-4: a bundle that changed after its review is refused with changed-since-review and nothing is written', async () => {
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, { 'tidy/SKILL.md': skillText('tidy'), 'tidy/run.py': 'print(1)\n' })
    const { catalog, root } = await catalogHarness({ config: { sources: [{ id: 'mine', kind: 'local', path: folder }] } })
    await catalog.refresh({ sourceId: sourceId('mine') })
    const review = await catalog.preview({ sourceId: sourceId('mine'), name: 'tidy' })
    expect(review.commit).toBeUndefined()
    writeFileSync(join(folder, 'tidy', 'run.py'), 'print(2)\n')
    expect(await failure(catalog.installSkill({ sourceId: sourceId('mine'), name: 'tidy', treeHash: review.treeHash }))).toEqual({
      code: 'skill-catalog/changed-since-review', details: { sourceId: 'mine', name: 'tidy' },
    })
    expect(readdirSync(join(root, 'installed'))).toEqual([])
    expect(readdirSync(join(root, 'tmp'))).toEqual([])
    expect(await catalog.installed()).toEqual([])
  })

  it('AC-5: install writes exactly the reviewed bytes, records the ledger entry, and serves the skill to the registry', async () => {
    const repo = gitRepo({
      'pack/deploy/SKILL.md': '---\nname: deploy\ndescription: Deploy the app.\nwhenToUse: When shipping.\nuser-invocable: false\n---\nRun the deploy.\n',
      'pack/deploy/steps/one.md': 'Step one.\n',
    })
    git(repo.dir, 'branch', 'release')
    const { catalog, root, ctx } = await catalogHarness({ config: { sources: [{ id: 'ops', kind: 'git', url: repo.url, ref: 'release' }] } })
    await catalog.refresh({ sourceId: sourceId('ops') })
    const review = await catalog.preview({ sourceId: sourceId('ops'), name: 'deploy' })
    const installed = await catalog.installSkill({ sourceId: sourceId('ops'), name: 'deploy', treeHash: review.treeHash })
    const managed = join(root, 'installed', 'deploy')
    for (const file of review.files) {
      expect(sha(readFileSync(join(managed, ...file.path.split('/'))))).toBe(file.sha256)
    }
    expect(readdirSync(managed).sort()).toEqual(['SKILL.md', 'steps'])
    expect(installed).toMatchObject({
      name: 'deploy', sourceId: 'ops', sourceRemoved: false, status: 'ok', enabled: true,
      origin: { kind: 'git', url: repo.url, ref: 'release', commit: review.commit },
      treeHash: review.treeHash, description: 'Deploy the app.', whenToUse: 'When shipping.',
      invocation: { modelInvocable: true, userInvocable: false },
      files: review.files.map(({ path, bytes, sha256, executable }) => ({ path, bytes, sha256, executable })),
    })
    expect(Date.parse(installed.installedAt)).not.toBeNaN()
    expect(await catalog.installed()).toEqual([installed])
    const [summary] = await ctx.skills.list()
    expect(summary).toMatchObject({
      name: 'deploy', source: 'catalog', provider: 'catalog', path: join(managed, 'SKILL.md'),
      resourceBase: { kind: 'directory', path: managed },
    })
    const loaded = await ctx.skills.get('deploy')
    expect(loaded).toMatchObject({ name: 'deploy', content: 'Run the deploy.', whenToUse: 'When shipping.' })
    const view = await catalog.view({ target: { kind: 'installed', name: 'deploy' } })
    expect(view).toMatchObject({ path: 'SKILL.md', binary: false, sha256: review.files[0]!.sha256 })
    expect((await catalog.sources())[0]!.bundles).toMatchObject([{ name: 'deploy', state: 'installed', files: 2 }])
  })

  it('AC-5: an update replaces the managed copy, keeps the enabled state, and reports update first', async () => {
    const repo = gitRepo({ 'a/SKILL.md': skillText('alpha') })
    const { catalog, root } = await catalogHarness({ config: { sources: [{ id: 'one', kind: 'git', url: repo.url }] } })
    await catalog.refresh({ sourceId: sourceId('one') })
    const first = await catalog.preview({ sourceId: sourceId('one'), name: 'alpha' })
    await catalog.installSkill({ sourceId: sourceId('one'), name: 'alpha', treeHash: first.treeHash })
    await catalog.setEnabled({ name: 'alpha', enabled: false })
    writeTree(repo.dir, { 'a/SKILL.md': skillText('alpha', 'Second version.'), 'a/extra.md': 'extra\n' })
    commitAll(repo.dir)
    await catalog.refresh({ sourceId: sourceId('one') })
    expect((await catalog.sources())[0]!.bundles[0]!.state).toBe('update')
    const second = await catalog.preview({ sourceId: sourceId('one'), name: 'alpha' })
    const updated = await catalog.installSkill({ sourceId: sourceId('one'), name: 'alpha', treeHash: second.treeHash })
    expect(updated).toMatchObject({ enabled: false, description: 'Second version.', treeHash: second.treeHash })
    expect(readdirSync(join(root, 'installed', 'alpha')).sort()).toEqual(['SKILL.md', 'extra.md'])
    expect(readdirSync(join(root, 'tmp'))).toEqual([])
  })
})
