import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  catalogHarness, commitAll, failure, git, GIT_SUITE_TIMEOUT_MS, gitRepo, installFrom, scratch, skillText, sourceId, writeTree,
} from './harness.ts'

describe('skill catalog refresh', { timeout: GIT_SUITE_TIMEOUT_MS }, () => {
  it('AC-3: a refreshed source lists valid bundles with metadata, the cloned commit, and invalid bundles with their reasons', async () => {
    const repo = gitRepo({
      'skills/alpha/SKILL.md': skillText('alpha', 'Alpha skill.'),
      'skills/alpha/ref/guide.md': 'Guide.\n',
      '.claude/skills/hidden/SKILL.md': skillText('hidden-one', 'Found in a hidden folder.'),
      'skills/plain/SKILL.md': 'No frontmatter here.\n',
      'skills/broken/SKILL.md': '---\nname: [unclosed\n---\n',
      'skills/Bad_Name/SKILL.md': skillText('Bad_Name'),
      'skills/twin-a/SKILL.md': skillText('twin'),
      'skills/twin-b/SKILL.md': skillText('twin'),
      'a/b/c/d/e/SKILL.md': skillText('too-deep'),
      'README.md': '# Skills\n',
    })
    const { catalog, root } = await catalogHarness({ config: { sources: [{ id: 'team', kind: 'git', url: repo.url }] } })
    const view = await catalog.refresh({ sourceId: sourceId('team') })
    expect(view.refresh.commit).toBe(git(repo.dir, 'rev-parse', 'HEAD').trim())
    expect(Date.parse(view.refresh.refreshedAt!)).not.toBeNaN()
    expect(view.bundles.map(({ name, description, path, files, state }) => ({ name, description, path, files, state }))).toEqual([
      { name: 'alpha', description: 'Alpha skill.', path: 'skills/alpha', files: 2, state: 'absent' },
      { name: 'hidden-one', description: 'Found in a hidden folder.', path: '.claude/skills/hidden', files: 1, state: 'absent' },
    ])
    expect(view.bundles[0]!.bytes).toBeGreaterThan(0)
    expect(view.invalid).toEqual([
      { path: 'skills/Bad_Name', reason: 'name-invalid' },
      { path: 'skills/broken', reason: 'frontmatter-invalid' },
      { path: 'skills/plain', reason: 'frontmatter-missing' },
      { path: 'skills/twin-a', name: 'twin', reason: 'name-duplicate' },
      { path: 'skills/twin-b', name: 'twin', reason: 'name-duplicate' },
    ])
    expect(await catalog.sources()).toEqual([view])
    expect(existsSync(join(root, 'sources', 'team', '.git'))).toBe(true)
    expect(readdirSync(join(root, 'tmp'))).toEqual([])
  })

  it('AC-3: a SKILL.md at the source root makes the whole source one bundle', async () => {
    const repo = gitRepo({ 'SKILL.md': skillText('whole-repo'), 'reference/more.md': 'More.\n' })
    const { catalog } = await catalogHarness({ config: { sources: [{ id: 'solo', kind: 'git', url: repo.url }] } })
    const view = await catalog.refresh({ sourceId: sourceId('solo') })
    expect(view.bundles).toMatchObject([{ name: 'whole-repo', path: '.', files: 2 }])
    const installed = await installFrom(catalog, 'solo', 'whole-repo')
    expect(installed.files.map(file => file.path)).toEqual(['SKILL.md', 'reference/more.md'])
  })

  it('AC-3: a failed refresh shows the error and keeps the previous clone, commit, and listing until a refresh succeeds', async () => {
    const repo = gitRepo({ 'one/SKILL.md': skillText('first') })
    const { catalog, root } = await catalogHarness({ config: { sources: [{ id: 'team', kind: 'git', url: repo.url }] } })
    const before = await catalog.refresh({ sourceId: sourceId('team') })
    const head = git(join(root, 'sources', 'team'), 'rev-parse', 'HEAD')
    writeTree(repo.dir, { 'two/SKILL.md': skillText('second') })
    commitAll(repo.dir)
    renameSync(repo.dir, `${repo.dir}-moved`)
    expect((await failure(catalog.refresh({ sourceId: sourceId('team') }))).code).toBe('skill-catalog/git-failed')
    const [failed] = await catalog.sources()
    expect(failed!.refresh).toMatchObject({ commit: before.refresh.commit, refreshedAt: before.refresh.refreshedAt })
    expect(failed!.refresh.error).toMatchObject({ code: 'skill-catalog/git-failed' })
    expect(failed!.bundles).toEqual(before.bundles)
    expect(git(join(root, 'sources', 'team'), 'rev-parse', 'HEAD')).toBe(head)
    renameSync(`${repo.dir}-moved`, repo.dir)
    const after = await catalog.refresh({ sourceId: sourceId('team') })
    expect(after.refresh.error).toBeUndefined()
    expect(after.refresh.commit).not.toBe(before.refresh.commit)
    expect(after.bundles.map(bundle => bundle.name)).toEqual(['first', 'second'])
  })

  it('AC-3: an unknown ref fails the refresh with Git output and lists nothing', async () => {
    const repo = gitRepo({ 'one/SKILL.md': skillText('first') })
    const { catalog } = await catalogHarness({ config: { sources: [{ id: 'team', kind: 'git', url: repo.url, ref: 'no-such-branch' }] } })
    const failed = await failure(catalog.refresh({ sourceId: sourceId('team') }))
    expect(failed.code).toBe('skill-catalog/git-failed')
    expect((failed.details as { output: string }).output).toContain('no-such-branch')
    const [view] = await catalog.sources()
    expect(view).toMatchObject({ bundles: [], invalid: [], refresh: { error: { code: 'skill-catalog/git-failed' } } })
    expect(view!.refresh.refreshedAt).toBeUndefined()
  })

  it('AC-3: a local folder that disappears fails its refresh with path-not-found and keeps the previous listing', async () => {
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, { 'tool/SKILL.md': skillText('tool') })
    const { catalog } = await catalogHarness({ config: { sources: [{ id: 'mine', kind: 'local', path: folder }] } })
    const before = await catalog.refresh({ sourceId: sourceId('mine') })
    expect(before.refresh.commit).toBeUndefined()
    renameSync(folder, `${folder}-moved`)
    expect(await failure(catalog.refresh({ sourceId: sourceId('mine') }))).toEqual({
      code: 'skill-catalog/invalid-source', details: { reason: 'path-not-found' },
    })
    const [view] = await catalog.sources()
    expect(view!.bundles).toEqual(before.bundles)
    expect(view!.refresh.error?.code).toBe('skill-catalog/invalid-source')
    renameSync(`${folder}-moved`, folder)
  })

  it('AC-3: after a restart the listing comes from the existing clones and folders without Git, and stale staging and clones are deleted', async () => {
    const team = gitRepo({ 'one/SKILL.md': skillText('first') })
    const lost = gitRepo({ 'one/SKILL.md': skillText('lost') })
    const odd = gitRepo({ 'one/SKILL.md': skillText('odd') })
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, { 'tool/SKILL.md': skillText('tool') })
    const gone = scratch('squid-skill-catalog-gone-')
    writeTree(gone, { 'g/SKILL.md': skillText('gone-tool') })
    const sources = [
      { id: 'team', kind: 'git', url: team.url },
      { id: 'lost', kind: 'git', url: lost.url },
      { id: 'odd', kind: 'git', url: odd.url },
      { id: 'mine', kind: 'local', path: folder },
      { id: 'gone', kind: 'local', path: gone },
      { id: 'never', kind: 'local', path: `${folder}-never` },
    ]
    const first = await catalogHarness({ config: { sources } })
    for (const id of ['team', 'lost', 'odd', 'mine', 'gone']) await first.catalog.refresh({ sourceId: sourceId(id) })
    const expected = await first.catalog.sources()
    await first.stop()
    rmSync(gone, { recursive: true, force: true })
    rmSync(join(first.root, 'sources', 'lost', '.git', 'squid-skill-catalog.json'))
    writeFileSync(join(first.root, 'sources', 'odd', '.git', 'squid-skill-catalog.json'), '{"links":[1],"submodules":[]}')
    mkdirSync(join(first.root, 'sources', 'removed-source'), { recursive: true })
    mkdirSync(join(first.root, 'tmp', 'leftover'), { recursive: true })
    writeFileSync(join(first.root, 'empty-hooks', 'post-checkout'), 'exit 0')
    const spawn = vi.fn()
    const second = await catalogHarness({
      pool: first.pool, root: first.root, config: { sources },
      before: (ctx) => { vi.spyOn(ctx.subprocess, 'spawn').mockImplementation(spawn) },
    })
    expect(readdirSync(join(first.root, 'sources')).sort()).toEqual(['lost', 'odd', 'team'])
    expect(readdirSync(join(first.root, 'tmp'))).toEqual([])
    expect(readdirSync(join(first.root, 'empty-hooks'))).toEqual([])
    const views = await second.catalog.sources()
    expect(views[0]).toEqual(expected[0])
    expect(views[1]).toMatchObject({ bundles: [], unavailable: { code: 'skill-catalog/refresh-required' }, refresh: expected[1]!.refresh })
    expect(views[2]).toMatchObject({ bundles: [], unavailable: { code: 'skill-catalog/refresh-required' } })
    expect(views[3]).toEqual(expected[3])
    expect(views[4]).toMatchObject({ bundles: [], unavailable: { code: 'skill-catalog/invalid-source' } })
    expect(views[5]).toEqual({ source: sources[5], refresh: {}, bundles: [], invalid: [] })
    expect(await failure(second.catalog.preview({ sourceId: sourceId('lost'), name: 'lost' }))).toEqual({
      code: 'skill-catalog/bundle-not-found', details: { sourceId: 'lost', name: 'lost' },
    })
    expect(spawn).not.toHaveBeenCalled()
  })
})
