/**
 * specs/workspace/0007 AC-3, AC-4 and the library half of AC-5: staging one
 * block leaves the working file alone, staging picked lines and unstaging
 * them restores the index exactly, and discarding a block touches only that
 * block. A comparison that changed since it was shown is refused.
 */
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  applyPickedLines, classifyFailure, GIT_WRITE_ENV, InvalidSelectionError, readFileDiff, ScmOperationError, selectionCommand, textPatch,
  UnsafeRepositoryPathError,
} from '../src/index.ts'
import type { ScmDiffHunk, ScmDiffSide, ScmSelectionRequest } from '../src/index.ts'
import { git, nodeReader, realRunner, scratchDir } from './support.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

const signal = new AbortController().signal
const OPTIONS = { maxFileBytes: 1024 * 1024, diffTimeoutMs: 1000 }

function numbered(count: number, edit: Record<number, string | null> = {}): string {
  const lines: string[] = []
  for (let n = 1; n <= count; n += 1) {
    const line = n in edit ? edit[n] : `l${n}`
    if (line !== null && line !== undefined) lines.push(line)
  }
  return `${lines.join('\n')}\n`
}

/** A repository whose `f.txt` is committed with `text`. */
async function repository(text: string): Promise<string> {
  const repo = await realpath(await scratchDir('squid-scm-selection-', cleanups))
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'core.autocrlf', 'false')
  await writeFile(join(repo, 'f.txt'), text)
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')
  return repo
}

async function hunks(repo: string, side: ScmDiffSide, path = 'f.txt'): Promise<ScmDiffHunk[]> {
  const diff = await readFileDiff(realRunner(), repo, { path, side }, nodeReader(repo), OPTIONS, signal)
  if (diff.kind !== 'text') throw new Error(`expected a text comparison, got ${diff.kind}`)
  return diff.hunks
}

async function act(repo: string, request: ScmSelectionRequest): Promise<void> {
  const runner = realRunner()
  const command = await selectionCommand(runner, { root: repo, hardening: [] }, request, nodeReader(repo), OPTIONS, signal)
  if (command === undefined) return
  const done = await runner.run(command.args, { cwd: repo, env: GIT_WRITE_ENV, signal, stdin: command.stdin })
  expect(done.stderr).toBe('')
  expect(done.exitCode).toBe(0)
}

function block(shown: ScmDiffHunk[], hunk: number, lines?: number[]): ScmSelectionRequest['selection'][number] {
  const picked = shown[hunk]
  if (picked === undefined) throw new Error(`no hunk ${hunk}`)
  return { hunk, shown: picked, ...lines === undefined ? {} : { lines } }
}

describe('picked lines', () => {
  it('keeps unpicked removals, drops unpicked additions, and keeps each side\'s missing final newline', () => {
    const hunk: ScmDiffHunk = { oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, lines: [' a', '-b', '-c', '+B', '+C'] }
    expect(applyPickedLines('a\nb\nc\n', 'a\nB\nC\n', [hunk], new Map([[0, new Set([1, 4])]]))).toBe('a\nc\nC\n')
    const tail: ScmDiffHunk = { oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: [' a', ' b', '+c'] }
    expect(applyPickedLines('a\nb', 'a\nb\nc', [tail], new Map([[0, 'all']]))).toBe('a\nb\nc')
    expect(applyPickedLines('a\nb', 'a\nb\nc', [tail], new Map())).toBe('a\nb')
    expect(() => applyPickedLines('x\n', 'a\nb\n', [tail], new Map())).toThrow(InvalidSelectionError)
  })

  it('writes a Git patch with quoted unusual paths, and none for equal texts', () => {
    expect(textPatch('a b.txt', 'x\n', 'y\n')).toBe('diff --git a/a b.txt b/a b.txt\n--- a/a b.txt\n+++ b/a b.txt\n@@ -1,1 +1,1 @@\n-x\n+y\n')
    expect(textPatch('tab\there', 'x\n', 'y\n')).toContain('--- "a/tab\\there"\n')
    expect(textPatch('a.txt', 'x\n', 'x\n')).toBeUndefined()
    expect(classifyFailure({ stdout: '', stderr: 'error: patch failed: f.txt:1\nerror: f.txt: patch does not apply' })).toBe('scm/patch-failed')
  })
})

describe('block and line actions (AC-3 to AC-5)', () => {
  it('stages one of two blocks into the index and leaves the working file as it was (AC-3)', async () => {
    const repo = await repository(numbered(20))
    const working = numbered(20, { 2: 'L2', 18: 'L18' })
    await writeFile(join(repo, 'f.txt'), working)
    const shown = await hunks(repo, 'working-tree')
    expect(shown).toHaveLength(2)
    await act(repo, { path: 'f.txt', action: 'stage', selection: [block(shown, 0)] })
    expect(git(repo, 'show', ':f.txt')).toBe(numbered(20, { 2: 'L2' }))
    expect(await readFile(join(repo, 'f.txt'), 'utf8')).toBe(working)
    expect(git(repo, 'status', '--porcelain')).toBe('MM f.txt\n')
  })

  it('stages picked added and removed lines, and unstaging them restores the index exactly (AC-4)', async () => {
    const repo = await repository(numbered(10))
    await writeFile(join(repo, 'f.txt'), numbered(10, { 5: 'x', 6: 'y' }))
    const shown = await hunks(repo, 'working-tree')
    expect(shown[0]?.lines).toEqual([' l2', ' l3', ' l4', '-l5', '-l6', '+x', '+y', ' l7', ' l8', ' l9'])
    await act(repo, { path: 'f.txt', action: 'stage', selection: [block(shown, 0, [3, 6])] })
    expect(git(repo, 'show', ':f.txt')).toBe('l1\nl2\nl3\nl4\nl6\ny\nl7\nl8\nl9\nl10\n')
    const staged = await hunks(repo, 'index')
    const added = staged[0]?.lines.indexOf('+y') ?? -1
    await act(repo, { path: 'f.txt', action: 'unstage', selection: [block(staged, 0, [added])] })
    expect(git(repo, 'show', ':f.txt')).toBe(numbered(10, { 5: null }))
    await act(repo, { path: 'f.txt', action: 'unstage', selection: [block(await hunks(repo, 'index'), 0)] })
    expect(git(repo, 'rev-parse', ':f.txt')).toBe(git(repo, 'rev-parse', 'HEAD:f.txt'))
  })

  it('discards one block from the working file and leaves the index alone (AC-5)', async () => {
    const repo = await repository(numbered(20))
    await writeFile(join(repo, 'f.txt'), numbered(20, { 2: 'L2', 18: 'L18' }))
    await act(repo, { path: 'f.txt', action: 'discard', selection: [block(await hunks(repo, 'working-tree'), 1)] })
    expect(await readFile(join(repo, 'f.txt'), 'utf8')).toBe(numbered(20, { 2: 'L2' }))
    expect(git(repo, 'rev-parse', ':f.txt')).toBe(git(repo, 'rev-parse', 'HEAD:f.txt'))
  })

  it('keeps a missing final newline and carriage returns', async () => {
    const repo = await repository('a\nb')
    await writeFile(join(repo, 'f.txt'), 'a\nb\nc')
    await act(repo, { path: 'f.txt', action: 'stage', selection: [block(await hunks(repo, 'working-tree'), 0)] })
    expect(git(repo, 'show', ':f.txt')).toBe('a\nb\nc')
    await writeFile(join(repo, 'f.txt'), 'a\r\nB\r\nc')
    await act(repo, { path: 'f.txt', action: 'stage', selection: [block(await hunks(repo, 'working-tree'), 0)] })
    expect(git(repo, 'show', ':f.txt')).toBe('a\r\nB\r\nc')
  })

  it('refuses a comparison that changed, a context line, an untracked file and an unsafe path', async () => {
    const repo = await repository(numbered(20))
    await writeFile(join(repo, 'f.txt'), numbered(20, { 2: 'L2' }))
    const shown = await hunks(repo, 'working-tree')
    await writeFile(join(repo, 'f.txt'), numbered(20, { 2: 'Z2' }))
    const stale = act(repo, { path: 'f.txt', action: 'stage', selection: [block(shown, 0)] })
    await expect(stale).rejects.toBeInstanceOf(ScmOperationError)
    await expect(stale).rejects.toMatchObject({ code: 'scm/patch-failed' })
    const fresh = await hunks(repo, 'working-tree')
    await expect(act(repo, { path: 'f.txt', action: 'stage', selection: [block(fresh, 0, [0])] })).rejects.toBeInstanceOf(InvalidSelectionError)
    await writeFile(join(repo, 'new.txt'), 'n\n')
    const untracked = await hunks(repo, 'working-tree', 'new.txt')
    await expect(act(repo, { path: 'new.txt', action: 'stage', selection: [block(untracked, 0)] })).rejects.toBeInstanceOf(InvalidSelectionError)
    await expect(act(repo, { path: '../f.txt', action: 'stage', selection: [block(fresh, 0)] })).rejects.toBeInstanceOf(UnsafeRepositoryPathError)
    expect(git(repo, 'rev-parse', ':f.txt')).toBe(git(repo, 'rev-parse', 'HEAD:f.txt'))
  })
})
