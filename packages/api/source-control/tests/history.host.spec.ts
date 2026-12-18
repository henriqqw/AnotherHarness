/**
 * specs/workspace/0007 AC-1 and AC-2 at the Remote boundary: `history` pages
 * the branch's commits with its upstream's and marks incoming and outgoing
 * ones without trust or a fetch; `commitChanges` and the `commit` side of
 * `diff` open a commit's files against its first parent.
 */
import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@squidharness/cordis'
import LocalFileSystem from '@squidharness/squid-fs-local'
import type { SessionId } from '@squidharness/squid-session/types'
import LocalSubprocessRuntime from '@squidharness/squid-subprocess-local'
import { RemoteError } from '@squidharness/squid-typert-protocol'
import SourceControl, { type Config } from '../src/index.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  })
}

async function scratch(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'squid-api-scm-history-')))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function boot(config: Partial<Config> = {}): Promise<Context> {
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(LocalFileSystem)
  await ctx.plugin(SourceControl, { refreshDebounceMs: 10, ...config } as Config)
  return ctx
}

const scope = (workspaceRoot: string) => ({ sessionId: 's' as SessionId, workspaceRoot })
const signal = () => new AbortController().signal

async function commit(repo: string, file: string, text: string, message: string): Promise<void> {
  await writeFile(join(repo, file), text)
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', message)
}

// Clones, commits and fetches spawn many git processes, which takes seconds on Windows.
describe('Graph over the Remote (AC-1, AC-2)', { timeout: 60_000 }, () => {
  it('pages the history with incoming and outgoing commits, untrusted and without reaching the remote', async () => {
    const base = await scratch()
    const remote = join(base, 'remote.git')
    git(base, 'init', '-q', '--bare', '-b', 'main', remote)
    const theirs = join(base, 'theirs')
    git(base, 'clone', '-q', remote, theirs)
    await commit(theirs, 'a.txt', 'a\n', 'init')
    git(theirs, 'push', '-q', 'origin', 'HEAD:main')
    const mine = join(base, 'mine')
    git(base, 'clone', '-q', remote, mine)
    for (const n of [1, 2, 3]) await commit(theirs, `t${n}.txt`, `${n}\n`, `theirs ${n}`)
    git(theirs, 'push', '-q')
    for (const n of [1, 2]) await commit(mine, `m${n}.txt`, `${n}\n`, `mine ${n}`)
    git(mine, 'fetch', '-q')
    const ctx = await boot({ historyPageSize: 10 })
    const spawn = vi.spyOn(ctx.subprocess, 'spawn')
    const page = await ctx.sourceControl.history(scope(mine), 0, signal())
    expect(page.commits).toHaveLength(6)
    expect(page.more).toBe(false)
    expect(page.incoming).toHaveLength(3)
    expect(page.outgoing).toHaveLength(2)
    const subjects = (hashes: readonly string[]) => hashes.map(hash => page.commits.find(entry => entry.hash === hash)?.subject)
    expect(subjects(page.incoming)).toEqual(['theirs 3', 'theirs 2', 'theirs 1'])
    expect(subjects(page.outgoing)).toEqual(['mine 2', 'mine 1'])
    const transport = new Set(['fetch', 'pull', 'push', 'ls-remote', 'clone'])
    expect(spawn.mock.calls.map(([spec]) => spec.argv).filter(argv => argv.some(arg => transport.has(arg)))).toEqual([])
  })

  it('pages past the page size, and returns an empty page on an unborn branch', async () => {
    const repo = await scratch()
    git(repo, 'init', '-q', '-b', 'main')
    const ctx = await boot({ historyPageSize: 10 })
    expect(await ctx.sourceControl.history(scope(repo), 0, signal())).toEqual({ commits: [], incoming: [], outgoing: [], more: false })
    for (let n = 0; n < 12; n++) await commit(repo, 'a.txt', `${n}\n`, `c${n}`)
    const first = await ctx.sourceControl.history(scope(repo), 0, signal())
    expect(first.commits).toHaveLength(10)
    expect(first.more).toBe(true)
    const second = await ctx.sourceControl.history(scope(repo), 10, signal())
    expect(second.commits.map(entry => entry.subject)).toEqual(['c1', 'c0'])
    expect(second.more).toBe(false)
  })

  it('lists a commit\'s files and compares one with the first parent; an abbreviated name is a bad request', async () => {
    const repo = await scratch()
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'core.autocrlf', 'false')
    await commit(repo, 'a.txt', 'one\n', 'init')
    await commit(repo, 'a.txt', 'two\n', 'edit')
    const head = git(repo, 'rev-parse', 'HEAD').trim()
    const ctx = await boot()
    expect(await ctx.sourceControl.commitChanges(scope(repo), head, signal())).toEqual([{ path: 'a.txt', status: 'modified' }])
    const diff = await ctx.sourceControl.diff(scope(repo), { path: 'a.txt', side: 'commit', commit: head }, signal())
    expect(diff.kind === 'text' && diff.hunks.flatMap(hunk => hunk.lines)).toEqual(['-one', '+two'])
    const refusal = await ctx.sourceControl.commitChanges(scope(repo), head.slice(0, 7), signal()).catch((error: unknown) => error)
    expect(refusal instanceof RemoteError && String(refusal.code)).toBe('gateway/bad-request')
  })
})
