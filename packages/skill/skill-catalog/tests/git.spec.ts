import { readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi, type MockInstance } from 'vitest'
import type { Context } from '@squidharness/cordis'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@squidharness/squid-subprocess'
import { GIT_ENV, hardeningArgs } from '../src/index.ts'
import {
  catalogHarness, failure, GIT_SUITE_TIMEOUT_MS, gitRepo, installFrom, scratch, skillText, sourceId, writeTree,
} from './harness.ts'

interface Spies {
  spawn?: MockInstance<Context['subprocess']['spawn']>
  resolve?: MockInstance<Context['subprocess']['resolveExecutable']>
}

function spyOn(spies: Spies) {
  return (ctx: Context): void => {
    spies.spawn = vi.spyOn(ctx.subprocess, 'spawn')
    spies.resolve = vi.spyOn(ctx.subprocess, 'resolveExecutable')
  }
}

/** A spawn stand-in that never exits until its signal aborts. */
function hangingHandle(spec: SubprocessSpawnSpec): SubprocessHandle {
  const done = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    spec.signal!.addEventListener('abort', () => { resolve({ exitCode: null, signal: 'SIGTERM' }) }, { once: true })
  })
  return {
    stdin: undefined, stdout: undefined, stderr: undefined, control: undefined, collected: {}, done,
    terminate: () => {}, waitForExit: async () => true,
  }
}

describe('skill catalog Git boundary', { timeout: GIT_SUITE_TIMEOUT_MS }, () => {
  it('AC-2: start, listing, review, install, view, enable, disable, remove, and a local Refresh spawn no subprocess', async () => {
    const repo = gitRepo({ 'x/SKILL.md': skillText('remote-skill') })
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, { 'tool/SKILL.md': skillText('local-tool'), 'tool/run.sh': 'echo hi\n' })
    const spies: Spies = {}
    const { catalog } = await catalogHarness({
      before: spyOn(spies),
      config: { sources: [{ id: 'remote', kind: 'git', url: repo.url }, { id: 'mine', kind: 'local', path: folder }] },
    })
    await catalog.sources()
    await catalog.installed()
    await catalog.refresh({ sourceId: sourceId('mine') })
    await installFrom(catalog, 'mine', 'local-tool')
    await catalog.view({ target: { kind: 'installed', name: 'local-tool' }, path: 'run.sh' })
    await catalog.view({ target: { kind: 'source', sourceId: sourceId('mine'), name: 'local-tool' } })
    await catalog.setEnabled({ name: 'local-tool', enabled: false })
    await catalog.setEnabled({ name: 'local-tool', enabled: true })
    await catalog.installed()
    await catalog.removeSkill({ name: 'local-tool' })
    expect((await catalog.sources())[0]!.refresh).toEqual({})
    expect(spies.spawn).not.toHaveBeenCalled()
    expect(spies.resolve).not.toHaveBeenCalled()
  })

  it('AC-2: Refresh of one Git source runs hardened Git for that source only', async () => {
    const first = gitRepo({ 'a/SKILL.md': skillText('first-skill') })
    const second = gitRepo({ 'b/SKILL.md': skillText('second-skill') })
    const spies: Spies = {}
    const { catalog, root } = await catalogHarness({
      before: spyOn(spies),
      config: { allowedGitProtocols: ['https', 'file'], sources: [
        { id: 'first', kind: 'git', url: first.url }, { id: 'second', kind: 'git', url: second.url },
      ] },
    })
    await catalog.refresh({ sourceId: sourceId('first') })
    expect(spies.resolve).toHaveBeenCalledTimes(1)
    const calls = spies.spawn!.mock.calls.map(([spec]) => spec)
    expect(calls.map(spec => spec.argv.slice(13, 14)[0])).toEqual(['clone', 'rev-parse', 'ls-tree'])
    const flags = hardeningArgs({ hooksPath: join(root, 'empty-hooks'), allowedProtocols: ['https', 'file'], timeoutMs: 1, outputMaxBytes: 1 })
    expect(flags).toEqual([
      '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.file.allow=always',
      '-c', `core.hooksPath=${join(root, 'empty-hooks')}`, '-c', 'core.symlinks=false', '-c', 'core.fsmonitor=false',
    ])
    for (const spec of calls) {
      expect(spec.argv.slice(1, 13)).toEqual(flags)
      expect(spec.env).toEqual(GIT_ENV)
      expect(spec.stdio.stdin).toBe('ignore')
      expect(spec.stdio.stderr).toEqual({ maxBytes: 65_536 })
      expect(JSON.stringify(spec.argv)).not.toContain(second.url)
    }
    const clone = calls[0]!.argv.slice(13)
    expect(clone.slice(0, 7)).toEqual(['clone', '--depth', '1', '--no-tags', '--single-branch', '--no-recurse-submodules', '--'])
    expect(clone[7]).toBe(first.url)
    expect(GIT_ENV).toEqual({
      GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never',
      GIT_LFS_SKIP_SMUDGE: '1', LC_ALL: 'C',
    })
    expect(readdirSync(join(root, 'sources'))).toEqual(['first'])
  })

  it('AC-2: a missing Git fails the Refresh with git-unavailable while local folders keep working', async () => {
    const repo = gitRepo({ 'x/SKILL.md': skillText('remote-skill') })
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, { 'tool/SKILL.md': skillText('local-tool') })
    const spies: Spies = {}
    const { catalog } = await catalogHarness({
      before: spyOn(spies),
      config: { sources: [{ id: 'remote', kind: 'git', url: repo.url }, { id: 'mine', kind: 'local', path: folder }] },
    })
    spies.resolve!.mockRejectedValue(new Error('not found'))
    expect(await failure(catalog.refresh({ sourceId: sourceId('remote') }))).toEqual({ code: 'skill-catalog/git-unavailable', details: {} })
    const [remote] = await catalog.sources()
    expect(remote!.refresh.error).toMatchObject({ code: 'skill-catalog/git-unavailable', message: 'Git is not installed' })
    expect((await catalog.refresh({ sourceId: sourceId('mine') })).bundles.map(bundle => bundle.name)).toEqual(['local-tool'])
    expect(spies.spawn).not.toHaveBeenCalled()
  })

  it('AC-2: the macOS Xcode stub counts as Git only when developer tools are selected', async () => {
    const repo = gitRepo({ 'x/SKILL.md': skillText('remote-skill') })
    const spies: Spies = {}
    const { catalog } = await catalogHarness({ before: spyOn(spies), config: { sources: [{ id: 'remote', kind: 'git', url: repo.url }] } })
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    try {
      spies.resolve!.mockResolvedValue('/usr/bin/git')
      spies.spawn!.mockImplementationOnce(spec => ({ ...hangingHandle(spec), done: Promise.reject(new Error('no xcode-select')) }))
      expect((await failure(catalog.refresh({ sourceId: sourceId('remote') }))).code).toBe('skill-catalog/git-unavailable')
      expect(spies.spawn!.mock.calls[0]![0].argv).toEqual(['/usr/bin/xcode-select', '-p'])
      spies.spawn!.mockImplementationOnce(spec => ({ ...hangingHandle(spec), done: Promise.resolve({ exitCode: 0, signal: null }) }))
      spies.spawn!.mockImplementationOnce(spec => ({ ...hangingHandle(spec), done: Promise.reject(new Error('spawn ENOENT')) }))
      const ran = await failure(catalog.refresh({ sourceId: sourceId('remote') }))
      expect(ran.code).toBe('skill-catalog/git-unavailable')
      expect(spies.spawn!.mock.calls[2]![0].argv[0]).toBe('/usr/bin/git')
    } finally {
      Object.defineProperty(process, 'platform', platform)
    }
  })

  it('AC-2: disposal terminates a running Git, deletes its staging directory, and rejects queued calls', async () => {
    const repo = gitRepo({ 'x/SKILL.md': skillText('remote-skill') })
    const spies: Spies = {}
    const { catalog, root, stop } = await catalogHarness({ before: spyOn(spies), config: { sources: [{ id: 'remote', kind: 'git', url: repo.url }] } })
    spies.spawn!.mockImplementation(hangingHandle)
    const running = catalog.refresh({ sourceId: sourceId('remote') })
    const queued = catalog.sources()
    await vi.waitFor(() => { expect(spies.spawn).toHaveBeenCalled() })
    await stop()
    await expect(running).rejects.toThrow('skill-catalog is stopping')
    await expect(queued).rejects.toThrow('skill-catalog is stopping')
    await expect(catalog.installed()).rejects.toThrow('skill-catalog is stopping')
    expect(readdirSync(join(root, 'tmp'))).toEqual([])
  })

  it('AC-2: a Git that cannot start or exceeds gitTimeoutMs fails the Refresh', async () => {
    const repo = gitRepo({ 'x/SKILL.md': skillText('remote-skill') })
    const spies: Spies = {}
    const { catalog, root } = await catalogHarness({
      before: spyOn(spies), config: { gitTimeoutMs: 50, sources: [{ id: 'remote', kind: 'git', url: repo.url }] },
    })
    spies.spawn!.mockImplementationOnce(hangingHandle)
    expect(await failure(catalog.refresh({ sourceId: sourceId('remote') }))).toEqual({
      code: 'skill-catalog/git-timeout', details: { timeoutMs: 50 },
    })
    expect(readdirSync(join(root, 'tmp'))).toEqual([])
    const late: Spies = {}
    const { catalog: other } = await catalogHarness({ before: spyOn(late), config: { sources: [{ id: 'remote', kind: 'git', url: repo.url }] } })
    late.resolve!.mockResolvedValueOnce(join(scratch('squid-skill-catalog-missing-'), 'no-git.exe'))
    expect((await failure(other.refresh({ sourceId: sourceId('remote') }))).code).toBe('skill-catalog/git-unavailable')
    late.spawn!.mockImplementationOnce(spec => ({
      ...hangingHandle(spec), done: Promise.resolve({ exitCode: 2, signal: null }),
      collected: { stderr: { readFrom: () => ({ text: '' }) } },
    }) as never)
    expect(await failure(other.refresh({ sourceId: sourceId('remote') }))).toEqual({
      code: 'skill-catalog/git-failed', details: { exitCode: 2, output: '' },
    })
    expect((await other.sources())[0]!.refresh.error?.message).toBe('git clone failed')
    renameSync(repo.dir, `${repo.dir}-gone`)
    const failed = await failure(other.refresh({ sourceId: sourceId('remote') }))
    expect(failed.code).toBe('skill-catalog/git-failed')
    expect(failed.details).toMatchObject({ exitCode: 128 })
    expect((failed.details as { output: string }).output).not.toBe('')
  })
})
