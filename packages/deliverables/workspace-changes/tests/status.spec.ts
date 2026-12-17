/** Working-tree git status for source-control decorations in file trees. */
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@squidharness/cordis'
import SessionStore from '@squidharness/squid-session'
import LocalSubprocessRuntime from '@squidharness/squid-subprocess-local'
import LocalFileSystem from '@squidharness/squid-fs-local'
import * as WorkspaceChanges from '../src/index.ts'
import type { GitRunner, GitRunResult } from '../src/git.ts'
import type { StatusRecord } from '@squidharness/squid-source-control'
import { toPosix } from '../src/paths.ts'
import { readGitStatus, stateOf, stateOfRecord } from '../src/status.ts'
import { git, scratchDir } from './support.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
  vi.restoreAllMocks()
})

const signal = new AbortController().signal

async function boot(config: Partial<WorkspaceChanges.Config> = {}) {
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(LocalFileSystem)
  await ctx.plugin(WorkspaceChanges, config as WorkspaceChanges.Config)
  return ctx
}

describe('git status parsing', () => {
  it('letters each porcelain code', () => {
    expect(['??', ' M', 'M ', 'MM', 'A ', 'AM', ' D', 'D ', 'UU', 'AA', 'DD', 'AU', ' T'].map(stateOf)).toEqual([
      'untracked', 'modified', 'modified', 'modified', 'added', 'added', 'deleted', 'deleted',
      'conflicted', 'conflicted', 'conflicted', 'conflicted', 'modified',
    ])
  })

  it('letters hardened status records, keeping the legacy states', () => {
    const record = (kind: StatusRecord['kind'], xy: string): StatusRecord => ({ kind, xy, path: 'p', submodule: false })
    expect([
      record('ordinary', '.M'), record('ordinary', 'A.'), record('ordinary', 'AM'), record('ordinary', '.D'),
      record('ordinary', 'MD'), record('ordinary', '.T'), record('unmerged', 'UU'), record('untracked', '??'),
    ].map(stateOfRecord)).toEqual(['modified', 'added', 'added', 'deleted', 'deleted', 'modified', 'conflicted', 'untracked'])
  })

  it('reads through the hardened reader, throws other git failures, and reports a capped output as truncated', async () => {
    const result = (exitCode: number, stdout = '', stderr = '', truncated = false): GitRunResult => ({ exitCode, stdout, stderr, truncated })
    const runner = (...results: GitRunResult[]) => {
      const run = vi.fn((_args: readonly string[]) => Promise.resolve(results.shift()!))
      const fake: Pick<GitRunner, 'run'> = { run }
      return { git: fake as GitRunner, run }
    }
    const head = '# branch.oid (initial)\0# branch.head main\0'
    await expect(readGitStatus(runner(result(1, '', 'broken')).git, '/repo', 10, signal)).rejects.toThrow('git rev-parse failed: broken')
    await expect(readGitStatus(runner(result(0, '/repo\n'), result(1), result(1, '', 'locked')).git, '/repo', 10, signal))
      .rejects.toThrow('git status failed: locked')
    expect(await readGitStatus(runner(result(128, '', 'fatal: detected dubious ownership in repository')).git, '/repo', 10, signal))
      .toEqual({ repository: false, entries: [], truncated: false })
    expect(await readGitStatus(runner(result(0, '/repo\n'), result(1), result(0, '? a\0', '', true)).git, '/repo', 10, signal))
      .toEqual({ repository: true, entries: [], truncated: true })
    const hardened = runner(result(0, '/repo\n'), result(0, 'local\0filter.x.clean\nevil\0'), result(0, `${head}1 .M N... 100644 100644 100644 ${'a'.repeat(40)} ${'a'.repeat(40)} src/a b.ts\0? n\0`))
    expect(await readGitStatus(hardened.git, '/repo', 1, signal)).toEqual({
      repository: true, entries: [{ absolutePath: toPosix(resolve('/repo', 'src/a b.ts')), state: 'modified' }], truncated: true,
    })
    expect(hardened.run.mock.calls[2]![0]).toEqual(expect.arrayContaining(['core.fsmonitor=false', 'filter.x.clean=', '--porcelain=v2', '--no-renames']))
  })
})

describe('workspaceChanges.status', () => {
  it('reports modified, added, deleted, and untracked files of the enclosing repository, from a subdirectory too', async () => {
    const cwd = await realpath(await scratchDir('squid-workspace-status-', cleanups))
    git(cwd, 'init', '-q', '-b', 'main')
    await mkdir(join(cwd, 'src'))
    await writeFile(join(cwd, 'src', 'a.ts'), 'a\n')
    await writeFile(join(cwd, 'gone.txt'), 'g\n')
    await writeFile(join(cwd, '.gitignore'), '*.log\n')
    git(cwd, 'add', '-A')
    git(cwd, 'commit', '-q', '-m', 'init')
    await writeFile(join(cwd, 'src', 'a.ts'), 'changed\n')
    await rm(join(cwd, 'gone.txt'))
    await writeFile(join(cwd, 'staged.txt'), 's\n')
    git(cwd, 'add', 'staged.txt')
    await writeFile(join(cwd, 'new.txt'), 'n\n')
    await writeFile(join(cwd, 'debug.log'), 'ignored\n')
    const ctx = await boot()
    const status = await ctx.workspaceChanges.status(join(cwd, 'src'), signal)
    const root = toPosix(cwd)
    expect(status.repository).toBe(true)
    expect(status.truncated).toBe(false)
    expect([...status.entries].sort((a, b) => a.absolutePath.localeCompare(b.absolutePath))).toEqual([
      { absolutePath: `${root}/gone.txt`, state: 'deleted' },
      { absolutePath: `${root}/new.txt`, state: 'untracked' },
      { absolutePath: `${root}/src/a.ts`, state: 'modified' },
      { absolutePath: `${root}/staged.txt`, state: 'added' },
    ])
  })

  it('reports no repository outside one or without git, and throws other git failures', async () => {
    const outside = await scratchDir('squid-workspace-status-none-', cleanups)
    const ctx = await boot()
    expect(await ctx.workspaceChanges.status(outside, signal)).toEqual({ repository: false, entries: [], truncated: false })
    await expect(ctx.workspaceChanges.status(join(outside, 'missing'), signal)).rejects.toThrow()
    const noGit = await boot()
    vi.spyOn(noGit.subprocess, 'resolveExecutable').mockRejectedValue(new Error('git: not found'))
    expect(await noGit.workspaceChanges.status(outside, signal)).toEqual({ repository: false, entries: [], truncated: false })
  })
})
