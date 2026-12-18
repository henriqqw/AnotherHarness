/**
 * specs/workspace/0007 AC-6 at the Remote boundary: `conflicts` lists a merge
 * conflict's regions without trust; `resolveConflict` rewrites one region
 * after trust and refuses a region that changed; `markResolved` refuses a file
 * with markers left and stages it once none remain, and removes a path one
 * side deleted.
 */
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@squidharness/cordis'
import LocalFileSystem from '@squidharness/squid-fs-local'
import type { SessionId } from '@squidharness/squid-session/types'
import LocalSubprocessRuntime from '@squidharness/squid-subprocess-local'
import SourceControl, { type Config, type ScmConflictRegion } from '../src/index.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  })
}

async function scratch(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'squid-api-scm-conflicts-')))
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
const signal = new AbortController().signal
const lines = (one: string, two: string) => `${['a', one, 'b', 'c', 'd', 'e', 'f', 'g', two, 'h'].join('\n')}\n`

/** A repository stopped in a merge: `f.txt` holds two conflicts, `gone.txt` was deleted on main and edited on feature. */
async function conflicted(): Promise<string> {
  const repo = await scratch()
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'core.autocrlf', 'false')
  await writeFile(join(repo, 'f.txt'), lines('1', '2'))
  await writeFile(join(repo, 'gone.txt'), 'g\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'base')
  git(repo, 'checkout', '-q', '-b', 'feature')
  await writeFile(join(repo, 'f.txt'), lines('theirs-1', 'theirs-2'))
  await writeFile(join(repo, 'gone.txt'), 'edited\n')
  git(repo, 'commit', '-q', '-am', 'theirs')
  git(repo, 'checkout', '-q', 'main')
  await writeFile(join(repo, 'f.txt'), lines('ours-1', 'ours-2'))
  git(repo, 'rm', '-q', 'gone.txt')
  git(repo, 'commit', '-q', '-am', 'ours')
  expect(() => git(repo, 'merge', '-q', 'feature')).toThrow()
  return repo
}

async function regions(ctx: Context, repo: string): Promise<readonly ScmConflictRegion[]> {
  const read = await ctx.sourceControl.conflicts(scope(repo), 'f.txt', signal)
  if (read.kind !== 'conflicts') throw new Error(`expected conflicts, got ${read.kind}`)
  return read.regions
}

describe('conflict actions over the Remote (AC-6)', { timeout: 60_000 }, () => {
  it('lists regions untrusted, resolves them after trust, and stages the file once no markers remain', async () => {
    const repo = await conflicted()
    const ctx = await boot({ trustFile: join(await scratch(), 'trust.json') })
    const [first] = await regions(ctx, repo)
    if (first === undefined) throw new Error('no conflict')
    const accept = { path: 'f.txt', index: 0, choice: 'current' as const, shown: first }
    await expect(ctx.sourceControl.resolveConflict(scope(repo), accept, signal)).rejects.toMatchObject({ code: 'scm/untrusted' })
    await ctx.sourceControl.trust(scope(repo), signal)
    await ctx.sourceControl.resolveConflict(scope(repo), accept, signal)
    await expect(ctx.sourceControl.resolveConflict(scope(repo), accept, signal)).rejects.toMatchObject({ code: 'scm/patch-failed' })
    await expect(ctx.sourceControl.markResolved(scope(repo), [{ path: 'f.txt' }], signal)).rejects.toMatchObject({ code: 'scm/markers-remain' })
    const [second] = await regions(ctx, repo)
    if (second === undefined) throw new Error('no second conflict')
    await ctx.sourceControl.resolveConflict(scope(repo), { path: 'f.txt', index: 0, choice: 'both', shown: second }, signal)
    expect(await readFile(join(repo, 'f.txt'), 'utf8')).toBe(lines('ours-1', 'ours-2\ntheirs-2'))
    await ctx.sourceControl.markResolved(scope(repo), [{ path: 'f.txt' }, { path: 'gone.txt', remove: true }], signal)
    expect(git(repo, 'diff', '--name-only', '--diff-filter=U')).toBe('')
    expect(git(repo, 'status', '--porcelain')).toBe('M  f.txt\n')
  })

  it('reports a file one side deleted as missing and refuses unsafe paths', async () => {
    const repo = await conflicted()
    const ctx = await boot({ trustFile: join(await scratch(), 'trust.json') })
    await rm(join(repo, 'gone.txt'))
    expect(await ctx.sourceControl.conflicts(scope(repo), 'gone.txt', signal)).toEqual({ kind: 'missing' })
    await expect(ctx.sourceControl.conflicts(scope(repo), '../x', signal)).rejects.toMatchObject({ code: 'gateway/bad-request' })
  })
})
