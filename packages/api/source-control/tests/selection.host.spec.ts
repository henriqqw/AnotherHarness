/**
 * specs/workspace/0007 AC-3 to AC-5 at the Remote boundary: `applySelection`
 * stages, unstages and discards blocks and lines; stage and discard need trust
 * while unstage does not; a comparison that changed since it was shown fails
 * with `scm/patch-failed`, and a selection naming no change is a bad request.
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
import SourceControl, { type Config, type ScmDiffHunk, type ScmDiffSide } from '../src/index.ts'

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
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'squid-api-scm-selection-')))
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

function numbered(edit: Record<number, string> = {}): string {
  return `${Array.from({ length: 20 }, (_, at) => edit[at + 1] ?? `l${at + 1}`).join('\n')}\n`
}

async function hunks(ctx: Context, repo: string, side: ScmDiffSide): Promise<ScmDiffHunk[]> {
  const diff = await ctx.sourceControl.diff(scope(repo), { path: 'f.txt', side }, signal)
  if (diff.kind !== 'text') throw new Error(`expected a text comparison, got ${diff.kind}`)
  return diff.hunks
}

function only(shown: ScmDiffHunk[], hunk: number): { hunk: number; shown: ScmDiffHunk } {
  const picked = shown[hunk]
  if (picked === undefined) throw new Error(`no hunk ${hunk}`)
  return { hunk, shown: picked }
}

describe('block and line actions over the Remote (AC-3 to AC-5)', { timeout: 60_000 }, () => {
  it('asks for trust before stage and discard, never before unstage, and applies each', async () => {
    const repo = await scratch()
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'core.autocrlf', 'false')
    await writeFile(join(repo, 'f.txt'), numbered())
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'init')
    await writeFile(join(repo, 'f.txt'), numbered({ 2: 'L2', 18: 'L18' }))
    const ctx = await boot({ trustFile: join(await scratch(), 'trust.json') })
    const changes = await hunks(ctx, repo, 'working-tree')
    const stage = { path: 'f.txt', action: 'stage' as const, selection: [only(changes, 0)] }
    await expect(ctx.sourceControl.applySelection(scope(repo), stage, signal)).rejects.toMatchObject({ code: 'scm/untrusted' })
    await ctx.sourceControl.trust(scope(repo), signal)
    await ctx.sourceControl.applySelection(scope(repo), stage, signal)
    expect(git(repo, 'show', ':f.txt')).toBe(numbered({ 2: 'L2' }))
    await ctx.sourceControl.revokeTrust(scope(repo), signal)
    const staged = await hunks(ctx, repo, 'index')
    await ctx.sourceControl.applySelection(scope(repo), { path: 'f.txt', action: 'unstage', selection: [only(staged, 0)] }, signal)
    expect(git(repo, 'diff', '--cached', '--name-only')).toBe('')
    await ctx.sourceControl.trust(scope(repo), signal)
    const discard = { path: 'f.txt', action: 'discard' as const, selection: [only(await hunks(ctx, repo, 'working-tree'), 1)] }
    await ctx.sourceControl.applySelection(scope(repo), discard, signal)
    expect(await readFile(join(repo, 'f.txt'), 'utf8')).toBe(numbered({ 2: 'L2' }))
  })

  it('fails a changed comparison with scm/patch-failed and a selection of context with gateway/bad-request', async () => {
    const repo = await scratch()
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'core.autocrlf', 'false')
    await writeFile(join(repo, 'f.txt'), numbered())
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'init')
    await writeFile(join(repo, 'f.txt'), numbered({ 2: 'L2' }))
    const ctx = await boot({ trustFile: join(await scratch(), 'trust.json') })
    await ctx.sourceControl.trust(scope(repo), signal)
    const shown = await hunks(ctx, repo, 'working-tree')
    await writeFile(join(repo, 'f.txt'), numbered({ 2: 'Z2' }))
    await expect(ctx.sourceControl.applySelection(scope(repo), { path: 'f.txt', action: 'stage', selection: [only(shown, 0)] }, signal))
      .rejects.toMatchObject({ code: 'scm/patch-failed' })
    const fresh = only(await hunks(ctx, repo, 'working-tree'), 0)
    await expect(ctx.sourceControl.applySelection(scope(repo), {
      path: 'f.txt', action: 'stage', selection: [{ ...fresh, lines: [0] }],
    }, signal)).rejects.toMatchObject({ code: 'gateway/bad-request' })
    expect(git(repo, 'diff', '--cached', '--name-only')).toBe('')
  })
})
