/** specs/workspace/0006 AC-1: a status read runs none of the commands a repository's own configuration names. */
import { chmod, mkdir, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FILTER_DRIVER_QUERY, readHardeningArgs, readRepositoryStatus, repositoryFilterDrivers, UnsafeRepositoryConfigError,
} from '../src/index.ts'
import { git, realRunner, scratchDir } from './support.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

const signal = new AbortController().signal

/** A repository whose configuration names a command for every hook point a status read can reach. */
async function hostileRepository() {
  const base = await realpath(await scratchDir('squid-scm-hardening-', cleanups))
  const markers = join(base, 'markers')
  await mkdir(markers)
  const mark = (name: string) => `${markers.replaceAll('\\', '/')}/${name}`
  const repo = join(base, 'repo')
  await mkdir(repo)
  git(repo, 'init', '-q', '-b', 'main')
  for (const file of ['local.txt', 'process.md', 'trusted.txt']) await writeFile(join(repo, file), 'a\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'init')
  const global = join(base, 'global.cfg')
  git(repo, 'config', '--file', global, 'filter.trusted.clean', `touch '${mark('trusted')}'; cat`)
  git(repo, 'config', 'core.fsmonitor', `touch '${mark('fsmonitor')}'; true`)
  git(repo, 'config', 'filter.local.clean', `touch '${mark('clean')}'; cat`)
  git(repo, 'config', 'filter.local.smudge', 'cat')
  git(repo, 'config', 'filter.local.required', 'true')
  git(repo, 'config', 'filter.long.process', `touch '${mark('process')}'; cat`)
  const hook = join(repo, '.git', 'hooks', 'post-index-change')
  await writeFile(hook, `#!/bin/sh\ntouch '${mark('hook')}'\n`)
  await chmod(hook, 0o755)
  await writeFile(join(repo, '.git', 'info', 'attributes'), 'local.txt filter=local\nprocess.md filter=long\ntrusted.txt filter=trusted\n')
  // Same-size edits: Git must read each file's content, through its filter, to see the change.
  let round = 0
  const edit = async () => {
    round += 1
    for (const file of ['local.txt', 'process.md', 'trusted.txt']) await writeFile(join(repo, file), `${round % 2 === 0 ? 'b' : 'c'}\n`)
    await rm(markers, { recursive: true, force: true })
    await mkdir(markers)
  }
  return { repo, markers, global, edit }
}

describe('hardened status read (AC-1)', () => {
  it('runs no repository-chosen command, while a plain status runs them and the user\'s own filter still runs', async () => {
    const { repo, markers, global, edit } = await hostileRepository()
    const env = { GIT_CONFIG_GLOBAL: global }

    await edit()
    await realRunner(env).run(['status', '--porcelain=v2'], { cwd: repo, signal })
    expect(await readdir(markers)).toEqual(expect.arrayContaining(['fsmonitor', 'clean', 'hook', 'trusted']))

    await edit()
    const status = await readRepositoryStatus(realRunner(env), repo, { limit: 100, untrackedFiles: 'all' }, signal)
    expect((await readdir(markers)).sort()).toEqual(['trusted'])
    expect(status).toMatchObject({ kind: 'repository', head: { kind: 'branch', name: 'main' } })
  })
})

describe('repository filter drivers', () => {
  it('names drivers from repository scopes only, once each, and ignores keys without a driver', () => {
    const stdout = [
      'system', 'filter.lfs.clean\ngit-lfs clean -- %f',
      'global', 'filter.mine.clean\nmine',
      'local', 'filter.x.clean\nevil',
      'local', 'filter.x.required',
      'worktree', 'filter.y.z.process\nevil',
      'command', 'filter.c.smudge\nevil',
      'local', 'filter.required\ntrue',
      '',
    ].join('\0')
    expect(repositoryFilterDrivers(stdout)).toEqual(['x', 'y.z', 'c'])
    expect(repositoryFilterDrivers('')).toEqual([])
  })

  it('refuses a driver name that git -c cannot express', () => {
    expect(() => repositoryFilterDrivers('local\0filter.a=b.clean\nevil\0')).toThrow(UnsafeRepositoryConfigError)
  })

  it('blanks each driver\'s commands after disabling the monitor and transports', () => {
    expect(readHardeningArgs([])).toEqual(['-c', 'core.fsmonitor=false', '-c', 'protocol.allow=never'])
    expect(readHardeningArgs(['x'])).toEqual([
      '-c', 'core.fsmonitor=false', '-c', 'protocol.allow=never',
      '-c', 'filter.x.clean=', '-c', 'filter.x.smudge=', '-c', 'filter.x.process=', '-c', 'filter.x.required=false',
    ])
    expect(FILTER_DRIVER_QUERY).toEqual(['config', '--show-scope', '-z', '--get-regexp', '^filter\\.'])
  })
})
