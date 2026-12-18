/**
 * specs/workspace/0006 AC-4: the `sourceControl` follow streams the repository and re-reads when it changes;
 * AC-11 and AC-12: `diff` serves a row's comparison, and nothing the namespace runs reaches the network.
 */
import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RemoteError } from '@squidharness/squid-typert-protocol'
import { Context } from '@squidharness/cordis'
import LocalFileSystem from '@squidharness/squid-fs-local'
import type { SessionId } from '@squidharness/squid-session/types'
import LocalSubprocessRuntime from '@squidharness/squid-subprocess-local'
import SourceControl, { type Config } from '../src/index.ts'
import { followRepository, type FollowDeps, type SnapshotRead } from '../src/follow.ts'
import type { ScmSnapshot } from '../src/types.ts'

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
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'squid-api-scm-')))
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

/** Pull snapshots until one satisfies the predicate. */
async function until(stream: AsyncIterator<ScmSnapshot>, accept: (snapshot: ScmSnapshot) => boolean): Promise<ScmSnapshot> {
  for (;;) {
    const next = await stream.next()
    if (next.done === true) throw new Error('follow ended')
    if (accept(next.value)) return next.value
  }
}

const paths = (snapshot: ScmSnapshot, group: 'index' | 'workingTree') =>
  snapshot.kind === 'repository' ? snapshot.groups[group].map(entry => entry.path) : []

// Every case spawns git several times, which takes seconds on Windows under a parallel run.
describe('sourceControl.follow (AC-4)', { timeout: 30_000 }, () => {
  it('sends the repository, then a new snapshot when the index changes and after refresh', async () => {
    const repo = await scratch()
    git(repo, 'init', '-q', '-b', 'main')
    await writeFile(join(repo, 'a.txt'), 'a\n')
    const ctx = await boot()
    const controller = new AbortController()
    cleanups.push(async () => { controller.abort() })
    const stream = ctx.sourceControl.follow(scope(repo), controller.signal)[Symbol.asyncIterator]()

    const first = await until(stream, () => true)
    expect(first).toMatchObject({ kind: 'repository', head: { kind: 'unborn', name: 'main' }, stashCount: 0, truncated: false })
    expect(paths(first, 'workingTree')).toEqual(['a.txt'])

    // `git add` rewrites `.git/index`; the git-directory watch wakes the follow. The bound is on
    // noticing the change (the next read starts), since how long git itself takes depends on the machine's load.
    const spawn = vi.spyOn(ctx.subprocess, 'spawn')
    git(repo, 'add', 'a.txt')
    const staging = performance.now()
    let noticed: number | undefined
    spawn.mockImplementation(function (this: unknown, ...args) {
      noticed ??= performance.now()
      spawn.mockRestore()
      return ctx.subprocess.spawn(...args)
    })
    const staged = await until(stream, snapshot => paths(snapshot, 'index').length > 0)
    expect((noticed ?? Infinity) - staging).toBeLessThan(1_000)
    expect(paths(staged, 'index')).toEqual(['a.txt'])
    expect(paths(staged, 'workingTree')).toEqual([])

    await writeFile(join(repo, 'b.txt'), 'b\n')
    const refreshed = await ctx.sourceControl.refresh(scope(repo), controller.signal)
    expect(paths(refreshed, 'workingTree')).toEqual(['b.txt'])
    expect(paths(await until(stream, snapshot => paths(snapshot, 'workingTree').length > 0), 'workingTree')).toEqual(['b.txt'])
    controller.abort()
    expect((await stream.next()).done).toBe(true)
  })

  it('reports a directory outside any repository, and a Host without git', async () => {
    const outside = await scratch()
    const ctx = await boot()
    expect(await ctx.sourceControl.refresh(scope(outside), AbortSignal.timeout(10_000))).toEqual({ kind: 'not-a-repository' })
    const noGit = await boot()
    vi.spyOn(noGit.subprocess, 'resolveExecutable').mockRejectedValue(new Error('git: not found'))
    expect(await noGit.sourceControl.refresh(scope(outside), AbortSignal.timeout(10_000))).toEqual({ kind: 'git-missing' })
  })
})

describe('sourceControl.diff (AC-11)', { timeout: 30_000 }, () => {
  it('compares a changed row and refuses a path outside the repository', async () => {
    const repo = await scratch()
    git(repo, 'init', '-q', '-b', 'main')
    await writeFile(join(repo, 'a.txt'), 'one\n')
    git(repo, 'add', 'a.txt')
    git(repo, 'commit', '-q', '-m', 'init')
    await writeFile(join(repo, 'a.txt'), 'two\n')
    const ctx = await boot()
    const signal = AbortSignal.timeout(10_000)
    const diff = await ctx.sourceControl.diff(scope(repo), { path: 'a.txt', side: 'working-tree' }, signal)
    expect(diff).toMatchObject({ kind: 'text', path: 'a.txt', before: true, after: true, coarse: false })
    expect(diff.kind === 'text' ? diff.hunks.flatMap(hunk => hunk.lines) : []).toEqual(['-one', '+two'])
    const refused = ctx.sourceControl.diff(scope(repo), { path: '../outside.txt', side: 'working-tree' }, signal)
    await expect(refused).rejects.toBeInstanceOf(RemoteError)
    await expect(refused).rejects.toMatchObject({ code: 'gateway/bad-request' })
    const big = await boot({ diffMaxFileBytes: 2 })
    expect(await big.sourceControl.diff(scope(repo), { path: 'a.txt', side: 'working-tree' }, signal))
      .toEqual({ kind: 'oversized', path: 'a.txt', display: 'a.txt' })
  })
})

describe('no network (AC-12)', { timeout: 60_000 }, () => {
  it('runs no git transport command while following, refreshing and comparing', async () => {
    const repo = await scratch()
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'remote', 'add', 'origin', 'https://example.invalid/repo.git')
    await writeFile(join(repo, 'a.txt'), 'a\n')
    const ctx = await boot()
    const spawn = vi.spyOn(ctx.subprocess, 'spawn')
    const controller = new AbortController()
    cleanups.push(async () => { controller.abort() })
    const stream = ctx.sourceControl.follow(scope(repo), controller.signal)[Symbol.asyncIterator]()
    await stream.next()
    await ctx.sourceControl.refresh(scope(repo), controller.signal)
    await ctx.sourceControl.diff(scope(repo), { path: 'a.txt', side: 'working-tree' }, controller.signal)
    controller.abort()
    const argvs = spawn.mock.calls.map(([spec]) => spec.argv)
    expect(argvs.length).toBeGreaterThan(0)
    const transport = new Set(['fetch', 'pull', 'push', 'ls-remote', 'clone', 'remote', 'submodule'])
    expect(argvs.filter(argv => argv.some(arg => transport.has(arg)))).toEqual([])
    expect(argvs.every(argv => argv.includes('protocol.allow=never') || argv.includes('rev-parse') || argv.includes('config')))
      .toBe(true)
  })

  it('runs no transport command for local operations, and one only when the user fetches', async () => {
    const repo = await scratch()
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'core.autocrlf', 'false')
    git(repo, 'config', 'commit.gpgsign', 'false')
    git(repo, 'config', 'user.email', 't@example.com')
    git(repo, 'config', 'user.name', 't')
    // A remote that cannot exist: the fetch fails at once, without a network.
    git(repo, 'remote', 'add', 'origin', join(repo, 'missing-remote.git'))
    await writeFile(join(repo, 'a.txt'), 'a\n')
    const ctx = await boot({ trustFile: join(await scratch(), 'trust.json') })
    const spawn = vi.spyOn(ctx.subprocess, 'spawn')
    const signal = new AbortController().signal
    await ctx.sourceControl.trust(scope(repo), signal)
    await ctx.sourceControl.stage(scope(repo), [{ path: 'a.txt' }], signal)
    await ctx.sourceControl.commit(scope(repo), { message: 'first' }, signal)
    await ctx.sourceControl.refs(scope(repo), signal)
    const transport = new Set(['fetch', 'pull', 'push', 'ls-remote', 'clone'])
    const network = (): Array<readonly string[]> =>
      spawn.mock.calls.map(([spec]) => spec.argv).filter(argv => argv.some(arg => transport.has(arg)))
    expect(network()).toEqual([])
    await expect(ctx.sourceControl.fetch(scope(repo), signal)).rejects.toBeInstanceOf(RemoteError)
    expect(network()).toHaveLength(1)
  })
})

describe('followRepository', { timeout: 30_000 }, () => {
  function bench(reads: SnapshotRead[]) {
    const nudges = new Set<() => void>()
    const watched: string[] = []
    const closed: string[] = []
    const deps: { -readonly [K in keyof FollowDeps]: FollowDeps[K] } = {
      read: vi.fn((): Promise<SnapshotRead> => Promise.resolve(reads.shift() ?? { snapshot: { kind: 'not-a-repository' } })),
      watch: (gitDir) => {
        watched.push(gitDir)
        return Promise.resolve(() => {
          closed.push(gitDir)
          return Promise.resolve()
        })
      },
      subscribe: (nudge) => {
        nudges.add(nudge)
        return () => { nudges.delete(nudge) }
      },
      debounceMs: 0,
      warn: vi.fn(),
    }
    return { deps, watched, closed, nudge: () => { for (const nudge of nudges) nudge() }, nudges }
  }
  const failed = (message: string): SnapshotRead => ({ snapshot: { kind: 'failed', message } })

  it('skips an unchanged snapshot, follows the git directory, and releases everything on abort', async () => {
    const { deps, watched, closed, nudge, nudges } = bench([
      { snapshot: { kind: 'failed', message: 'one' }, gitDir: '/a/.git' },
      { snapshot: { kind: 'failed', message: 'one' }, gitDir: '/a/.git' },
      { snapshot: { kind: 'failed', message: 'two' }, gitDir: '/b/.git' },
      failed('three'),
    ])
    const controller = new AbortController()
    const stream = followRepository(deps, controller.signal)[Symbol.asyncIterator]()
    expect((await stream.next()).value).toEqual({ kind: 'failed', message: 'one' })
    // Two nudges before the next pull coalesce into one read, which repeats
    // the snapshot and is not sent; the following nudge brings the change.
    nudge()
    nudge()
    const next = stream.next()
    await vi.waitFor(() => { expect(deps.read).toHaveBeenCalledTimes(2) })
    nudge()
    expect((await next).value).toEqual({ kind: 'failed', message: 'two' })
    expect(deps.read).toHaveBeenCalledTimes(3)
    expect(watched).toEqual(['/a/.git', '/b/.git'])
    expect(closed).toEqual(['/a/.git'])
    nudge()
    expect((await stream.next()).value).toEqual({ kind: 'failed', message: 'three' })
    expect(closed).toEqual(['/a/.git', '/b/.git'])
    const pending = stream.next()
    controller.abort()
    expect((await pending).done).toBe(true)
    expect(nudges.size).toBe(0)
  })

  it('keeps following when the git directory cannot be watched', async () => {
    const { deps, nudge } = bench([{ snapshot: { kind: 'failed', message: 'one' }, gitDir: '/a/.git' }, failed('two')])
    deps.watch = () => Promise.reject(new Error('watch unsupported'))
    const controller = new AbortController()
    const stream = followRepository(deps, controller.signal)[Symbol.asyncIterator]()
    await stream.next()
    expect(deps.warn).toHaveBeenCalledWith(expect.objectContaining({ message: 'watch unsupported' }))
    nudge()
    expect((await stream.next()).value).toEqual({ kind: 'failed', message: 'two' })
    controller.abort()
  })
})
