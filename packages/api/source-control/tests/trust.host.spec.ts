/**
 * specs/workspace/0006 AC-5: before trust, operations that can run repository
 * commands are refused with `scm/untrusted`; after `trust` they run. Also the
 * snapshot's trust flag, the trust file, a commit whose message travels on
 * standard input, undo of the last commit, and the path refusal of AC-6 at
 * the Remote boundary.
 */
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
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
  vi.unstubAllEnvs()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  })
}

async function scratch(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'squid-api-scm-trust-')))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function boot(config: Partial<Config> = {}): Promise<SourceControl> {
  // Commits the Host makes need an identity; the user's own configuration is not part of the fixture.
  for (const [name, value] of Object.entries({
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
  })) vi.stubEnv(name, value)
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(LocalFileSystem)
  await ctx.plugin(SourceControl, { refreshDebounceMs: 10, ...config } as Config)
  return ctx.sourceControl
}

const scope = (workspaceRoot: string) => ({ sessionId: 's' as SessionId, workspaceRoot })
const signal = () => new AbortController().signal

async function codeOf(work: Promise<unknown>): Promise<string | undefined> {
  const error = await work.then(() => undefined, (caught: unknown) => caught)
  return error instanceof RemoteError ? String(error.code) : undefined
}

async function repository(): Promise<string> {
  const repo = await scratch()
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'core.autocrlf', 'false')
  git(repo, 'config', 'commit.gpgsign', 'false')
  await writeFile(join(repo, 'a.txt'), 'one\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')
  return repo
}

// Each case spawns a few dozen git processes, which takes seconds on Windows.
describe('trust before operations (AC-5)', { timeout: 60_000 }, () => {
  it('refuses operations until the workspace is trusted, then runs them and keeps the decision', async () => {
    const repo = await repository()
    const trustFile = join(await scratch(), 'trust.json')
    const scm = await boot({ trustFile })
    await writeFile(join(repo, 'a.txt'), 'two\n')
    const before = await scm.refresh(scope(repo), signal())
    expect(before.kind === 'repository' && before.trusted).toBe(false)
    expect(await codeOf(scm.stage(scope(repo), [{ path: 'a.txt' }], signal()))).toBe('scm/untrusted')
    expect(await codeOf(scm.discard(scope(repo), [{ path: 'a.txt', untracked: false }], signal()))).toBe('scm/untrusted')
    expect(await codeOf(scm.commit(scope(repo), { message: 'x' }, signal()))).toBe('scm/untrusted')
    expect(await codeOf(scm.checkout(scope(repo), { kind: 'create', name: 'b' }, false, signal()))).toBe('scm/untrusted')
    expect(git(repo, 'status', '--porcelain=v1')).toBe(' M a.txt\n')
    await scm.trust(scope(repo), signal())
    const after = await scm.refresh(scope(repo), signal())
    expect(after.kind === 'repository' && after.trusted).toBe(true)
    await scm.stage(scope(repo), [{ path: 'a.txt' }], signal())
    expect(git(repo, 'status', '--porcelain=v1')).toBe('M  a.txt\n')
    const kept = JSON.parse(await readFile(trustFile, 'utf8')) as { trusted: string[] }
    expect(kept.trusted).toHaveLength(1)
    expect(kept.trusted[0]).not.toContain(repo)
    const again = await boot({ trustFile })
    await again.unstage(scope(repo), [{ path: 'a.txt' }], signal())
    expect(git(repo, 'status', '--porcelain=v1')).toBe(' M a.txt\n')
    await again.revokeTrust(scope(repo), signal())
    expect(await codeOf(again.stage(scope(repo), [{ path: 'a.txt' }], signal()))).toBe('scm/untrusted')
  })

  it('commits with the message on standard input, refuses an empty commit, and undoes the last commit', async () => {
    const repo = await repository()
    const scm = await boot()
    await scm.trust(scope(repo), signal())
    expect(await codeOf(scm.commit(scope(repo), { message: 'nothing' }, signal()))).toBe('scm/nothing-to-commit')
    await writeFile(join(repo, 'a.txt'), 'two\n')
    await scm.stage(scope(repo), [{ path: 'a.txt' }], signal())
    const message = '--amend "quoted" $HOME\n\nbody line'
    await scm.commit(scope(repo), { message }, signal())
    expect(git(repo, 'log', '-1', '--format=%B').trim()).toBe(message)
    expect(git(repo, 'status', '--porcelain=v1')).toBe('')
    await scm.undoLastCommit(scope(repo), signal())
    expect(git(repo, 'log', '--format=%s')).toBe('init\n')
    expect(git(repo, 'status', '--porcelain=v1')).toBe('M  a.txt\n')
    await scm.undoLastCommit(scope(repo), signal())
    expect(git(repo, 'status', '--porcelain=v1')).toBe('A  a.txt\n')
  })

  it('refuses a path outside the repository at the Remote boundary (AC-6), and initializes a folder without trust', async () => {
    const repo = await repository()
    const scm = await boot()
    await scm.trust(scope(repo), signal())
    expect(await codeOf(scm.stage(scope(repo), [{ path: '../outside.txt' }], signal()))).toBe('gateway/bad-request')
    expect(await codeOf(scm.discard(scope(repo), [{ path: '.git/config', untracked: true }], signal()))).toBe('gateway/bad-request')
    const plain = await scratch()
    expect(await codeOf(scm.stage(scope(plain), [{ path: 'x' }], signal()))).toBe('scm/not-a-repository')
    await scm.init(scope(plain), signal())
    expect((await scm.refresh(scope(plain), signal())).kind).toBe('repository')
  })
})
