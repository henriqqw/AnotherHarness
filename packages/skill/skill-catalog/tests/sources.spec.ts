/** Source entries saved through the profile's Loader and Settings services, and validated at load. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { boot, initProfile, readProfilePatches, type ProfileContext } from '@squidharness/squid-app-boot'
import ConfigEditor from '@squidharness/squid-config-editor'
import Settings from '@squidharness/squid-settings'
import SkillRegistry from '@squidharness/squid-skill'
import Storage from '@squidharness/squid-storage'
import * as StorageDomain from '@squidharness/squid-storage-domain'
import * as StorageJson from '@squidharness/squid-storage-json'
import LocalSubprocessRuntime from '@squidharness/squid-subprocess-local'
import SkillCatalog, { gitTransport, isGitRef, newSourceId, sourceRejection, type SkillSourceRequest } from '../src/index.ts'
import { sourceConfigs } from '../src/source.ts'
import {
  catalogHarness, failure, GIT_SUITE_TIMEOUT_MS, gitRepo, installFrom, scratch, skillText, sourceId, writeTree,
} from './harness.ts'

/** Boot a profile whose bundle mounts the catalog with Settings, storage, and the local subprocess runtime. */
async function profile() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'squid-skill-catalog-profile-')))
  const dir = join(home, 'profiles', 'test')
  initProfile(dir, ['test-bundle'])
  const bundle = join(dir, 'node_modules', 'test-bundle')
  mkdirSync(bundle, { recursive: true })
  writeFileSync(join(home, 'package.json'), '{"name":"test-installation"}\n')
  writeFileSync(join(bundle, 'package.json'), JSON.stringify({ name: 'test-bundle', version: '1.0.0', squid: { bundle: { patch: 'cordis.patch.yml' } } }))
  writeFileSync(join(bundle, 'cordis.patch.yml'), [
    '- insert:',
    '    - { id: config-editor, name: "cordis:editor" }',
    '    - { id: settings, name: "cordis:settings" }',
    '    - { id: storage, name: "cordis:storage" }',
    `    - { id: storage-json, name: "cordis:storageJson", config: { root: ${JSON.stringify(join(home, 'storages'))} } }`,
    '    - { id: storage-domain, name: "cordis:storageDomain", config: { backend: json } }',
    '    - { id: subprocess, name: "cordis:subprocess" }',
    '    - { id: skills, name: "cordis:skills" }',
    `    - { id: skill-catalog, name: "cordis:catalog", config: { root: ${JSON.stringify(join(home, 'catalog'))}, allowedGitProtocols: [https, ssh, file] } }`,
    '',
  ].join('\n'))
  writeFileSync(join(dir, 'cordis.yml'), '[]\n')
  const context: ProfileContext = {
    name: 'test', startedBundles: ['test-bundle'], dir, patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: join(home, 'package.json'), cwd: home, home, overlays: [], telemetryDisabledEnv: undefined,
  }
  const start = () => boot('test', join(dir, 'cordis.yml'), readProfilePatches('test', context), (root) => {
    root.provide('profileContext', context)
    Object.assign(root.loader.builtins, {
      editor: ConfigEditor, settings: Settings, storage: Storage, storageJson: StorageJson, storageDomain: StorageDomain,
      subprocess: LocalSubprocessRuntime, skills: SkillRegistry, catalog: SkillCatalog,
    })
  })
  return { home, patchPath: context.patchPath, start }
}

const patchText = (path: string): string => existsSync(path) ? readFileSync(path, 'utf8') : ''

describe('skill catalog sources', { timeout: GIT_SUITE_TIMEOUT_MS }, () => {
  it('AC-1: Add source saves an accepted entry in the profile patch without contacting the network and refuses the rest unchanged', async () => {
    const { home, patchPath, start } = await profile()
    let ctx: Awaited<ReturnType<typeof boot>> | undefined
    try {
      ctx = await start()
      const catalog = ctx.get('skillCatalog')!
      const spawn = vi.spyOn(ctx.subprocess, 'spawn')
      const resolve = vi.spyOn(ctx.subprocess, 'resolveExecutable')
      const added = await catalog.addSource({ kind: 'git', url: 'https://example.invalid/team/skills.git' })
      expect(added).toEqual({
        source: { id: 'skills', kind: 'git', url: 'https://example.invalid/team/skills.git' }, refresh: {}, bundles: [], invalid: [],
      })
      expect(patchText(patchPath)).toContain('id: skills')
      const folder = scratch('squid-skill-catalog-My Folder-')
      const local = await catalog.addSource({ kind: 'local', path: folder })
      expect(local.source).toMatchObject({ kind: 'local', path: folder })
      const scp = await catalog.addSource({ kind: 'git', url: 'git@example.invalid:team/skills.git', ref: 'release/v1' })
      expect(scp.source).toEqual({ id: 'skills-2', kind: 'git', url: 'git@example.invalid:team/skills.git', ref: 'release/v1' })
      const saved = patchText(patchPath)
      const refusals: [SkillSourceRequest, string][] = [
        [{ kind: 'git', url: 'ext::sh -c touch% /tmp/pwned' }, 'transport-syntax'],
        [{ kind: 'git', url: 'fd::17' }, 'transport-syntax'],
        [{ kind: 'git', url: 'http://example.invalid/x.git' }, 'protocol-not-allowed'],
        [{ kind: 'git', url: 'ftp://example.invalid/x.git' }, 'protocol-not-allowed'],
        [{ kind: 'git', url: '-uhelp' }, 'option-like'],
        [{ kind: 'git', url: 'https://user:token@example.invalid/x.git' }, 'user-info'],
        [{ kind: 'git', url: 'https://example.invalid/x.git', ref: '../main' }, 'invalid-ref'],
        [{ kind: 'git', url: 'relative/repo' }, 'relative-path'],
        [{ kind: 'local', path: 'relative/folder' }, 'relative-path'],
        [{ kind: 'local', path: join(home, 'missing') }, 'path-not-found'],
        [{ kind: 'git', url: 'https://example.invalid/team/skills.git', ref: 'main' }, 'duplicate'],
        [{ kind: 'local', path: `${folder}/` }, 'duplicate'],
      ]
      for (const [request, reason] of refusals) {
        expect(await failure(catalog.addSource(request))).toEqual({ code: 'skill-catalog/invalid-source', details: { reason } })
        expect(patchText(patchPath)).toBe(saved)
      }
      expect((await catalog.sources()).map(view => view.source.id)).toEqual(['skills', local.source.id, 'skills-2'])
      expect(spawn).not.toHaveBeenCalled()
      expect(resolve).not.toHaveBeenCalled()
      await ctx.fiber.dispose()
      ctx = await start()
      expect((await ctx.get('skillCatalog')!.sources()).map(view => view.source.id)).toEqual(['skills', local.source.id, 'skills-2'])
    } finally {
      try { await ctx?.fiber.dispose() } finally { rmSync(home, { recursive: true, force: true }) }
    }
  })

  it('AC-1: Remove source deletes its clone and refresh record, keeps its installed skills, and spawns nothing', async () => {
    const { home, patchPath, start } = await profile()
    let ctx: Awaited<ReturnType<typeof boot>> | undefined
    try {
      ctx = await start()
      const catalog = ctx.get('skillCatalog')!
      const repo = gitRepo({ 'tool/SKILL.md': skillText('tool') })
      const added = await catalog.addSource({ kind: 'git', url: repo.url })
      await catalog.refresh({ sourceId: added.source.id })
      await installFrom(catalog, added.source.id, 'tool')
      const spawn = vi.spyOn(ctx.subprocess, 'spawn')
      expect(await catalog.removeSource({ sourceId: added.source.id })).toEqual({ removed: true })
      expect(existsSync(join(home, 'catalog', 'sources', added.source.id))).toBe(false)
      expect(patchText(patchPath)).not.toContain(repo.url)
      expect(await catalog.sources()).toEqual([])
      expect(await catalog.installed()).toMatchObject([{ name: 'tool', sourceRemoved: true, status: 'ok' }])
      expect(await failure(catalog.removeSource({ sourceId: added.source.id }))).toEqual({
        code: 'skill-catalog/source-not-found', details: { sourceId: added.source.id },
      })
      expect(spawn).not.toHaveBeenCalled()
    } finally {
      try { await ctx?.fiber.dispose() } finally { rmSync(home, { recursive: true, force: true }) }
    }
  })

  it('AC-1: an entry written into the profile by hand that the Host refuses is listed as unavailable, never refreshed, and fails the row at the next load', async () => {
    const { home, start } = await profile()
    let ctx: Awaited<ReturnType<typeof boot>> | undefined
    try {
      ctx = await start()
      const catalog = ctx.get('skillCatalog')!
      const folder = scratch('squid-skill-catalog-local-')
      writeTree(folder, { 'tool/SKILL.md': skillText('tool') })
      const local = await catalog.addSource({ kind: 'local', path: folder })
      await catalog.refresh({ sourceId: local.source.id })
      await ctx.settings.update('skill-catalog', { sources: [local.source, { id: 'sneaky', kind: 'git', url: 'ext::sh -c id' }] })
      const spawn = vi.spyOn(ctx.subprocess, 'spawn')
      const views = await catalog.sources()
      expect(views[0]!.bundles.map(bundle => bundle.name)).toEqual(['tool'])
      expect(views[1]).toMatchObject({ bundles: [], unavailable: { code: 'skill-catalog/invalid-source' } })
      expect(await failure(catalog.refresh({ sourceId: sourceId('sneaky') }))).toEqual({
        code: 'skill-catalog/invalid-source', details: { reason: 'transport-syntax' },
      })
      expect(spawn).not.toHaveBeenCalled()
      await ctx.fiber.dispose()
      ctx = await start()
      expect(ctx.get('skillCatalog')).toBeUndefined()
    } finally {
      try { await ctx?.fiber.dispose() } finally { rmSync(home, { recursive: true, force: true }) }
    }
  })

  it('AC-1: the row fails at load naming a refused entry, a forbidden protocol, or an invalid setting', async () => {
    const bad = [{ id: 'team', kind: 'git', url: 'https://example.invalid/a.git' }, { id: 'sneaky', kind: 'git', url: 'ext::sh -c id' }]
    await expect(catalogHarness({ config: { allowedGitProtocols: ['https'], sources: bad } }))
      .rejects.toThrow('skill-catalog: sources[1] (id "sneaky") is refused: transport-syntax')
    const twice = [{ id: 'team', kind: 'git', url: 'https://example.invalid/a.git' }, { id: 'team', kind: 'git', url: 'https://example.invalid/b.git' }]
    await expect(catalogHarness({ config: { allowedGitProtocols: ['https'], sources: twice } })).rejects.toThrow('sources[1] (id "team") is refused: duplicate')
    await expect(catalogHarness({ config: { allowedGitProtocols: ['https', 'ext'] } })).rejects.toThrow()
    await expect(catalogHarness({ config: { allowedGitProtocols: ['fd'] } })).rejects.toThrow()
    await expect(catalogHarness({ config: { allowedGitProtocols: [] } })).rejects.toThrow('allowedGitProtocols must not be empty')
    await expect(catalogHarness({ config: { root: 'relative/root' } })).rejects.toThrow('root must be an absolute path')
    await expect(catalogHarness({ config: { rank: Number.POSITIVE_INFINITY } })).rejects.toThrow('rank must be a finite number')
    await expect(catalogHarness({ config: { sources: [{ id: 'Bad Id', kind: 'local', path: tmpdir() }] } })).rejects.toThrow()
  })

  it('AC-1: without the settings service and a profile entry, sources cannot change', async () => {
    const { catalog } = await catalogHarness()
    await expect(catalog.addSource({ kind: 'local', path: scratch('squid-skill-catalog-local-') }))
      .rejects.toThrow('changing sources requires the settings service and a profile entry')
    expect(await catalog.sources()).toEqual([])
  })

  it('AC-1: the URL, ref, and id grammar', () => {
    expect(gitTransport('https://example.invalid/a.git')).toEqual({ protocol: 'https' })
    expect(gitTransport('SSH://git@example.invalid/a.git')).toEqual({ protocol: 'ssh' })
    expect(gitTransport('git://example.invalid/a.git')).toEqual({ protocol: 'git' })
    expect(gitTransport('git://someone@example.invalid/a.git')).toEqual({ reason: 'user-info' })
    expect(gitTransport('file:///srv/repo')).toEqual({ protocol: 'file' })
    expect(gitTransport('host.example.invalid:team/a.git')).toEqual({ protocol: 'ssh' })
    expect(gitTransport(join(tmpdir(), 'repo'))).toEqual({ protocol: 'file' })
    expect(gitTransport('a/b:c')).toEqual({ reason: 'relative-path' })
    expect(gitTransport('transport::address')).toEqual({ reason: 'transport-syntax' })
    for (const ref of ['main', 'release/v1.2', 'feature_x-y', 'v1.0']) expect(isGitRef(ref)).toBe(true)
    for (const ref of ['', '-x', '/a', 'a..b', 'a//b', 'a/', 'a.', 'a.lock', 'a b', 'a@{1}', 'a~1']) expect(isGitRef(ref)).toBe(false)
    expect(sourceRejection({ kind: 'git', url: 'https://example.invalid/a.git' }, ['ssh'])).toBe('protocol-not-allowed')
    expect(newSourceId({ kind: 'git', url: 'https://example.invalid/Team/My_Skills.git/' }, new Set())).toBe('my-skills')
    expect(newSourceId({ kind: 'git', url: 'https://example.invalid/team/x.git' }, new Set(['x', 'x-2']))).toBe('x-3')
    expect(newSourceId({ kind: 'local', path: '/' }, new Set())).toBe('source')
    expect(newSourceId({ kind: 'local', path: `/${'a'.repeat(80)}` }, new Set())).toHaveLength(40)
    expect(sourceConfigs([{ id: 'team', kind: 'local', path: '/srv/team' }])).toEqual([{ id: 'team', kind: 'local', path: '/srv/team' }])
    expect(() => sourceConfigs([{ id: 'Not An Id', kind: 'local', path: '/srv/team' }])).toThrow('"Not An Id" is not a skill source id')
  })
})
