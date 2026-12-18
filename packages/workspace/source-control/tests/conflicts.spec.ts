/**
 * specs/workspace/0007 AC-6 (library half): a file with two conflicts from a
 * real merge resolves to the chosen sides without markers, and marking it
 * resolved stages it. diff3 sections, carriage returns, unclosed regions and
 * a region restarted inside another parse as Git writes them.
 */
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ConflictChangedError, markResolvedPlan, parseConflicts, resolveConflict, sameConflict, UnsafeRepositoryPathError } from '../src/index.ts'
import { git, scratchDir } from './support.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

const TWO = [
  'top', '<<<<<<< HEAD', 'ours 1', '=======', 'theirs 1', '>>>>>>> feature', 'middle',
  '<<<<<<< HEAD', 'ours 2', '||||||| base', 'base 2', '=======', 'theirs 2a', 'theirs 2b', '>>>>>>> feature', 'bottom', '',
].join('\n')

describe('conflict markers', () => {
  it('lists each region with its labels, sides and diff3 base', () => {
    const [first, second] = parseConflicts(TWO)
    expect(first).toEqual({ start: 2, end: 6, currentLabel: 'HEAD', incomingLabel: 'feature', current: ['ours 1'], incoming: ['theirs 1'] })
    expect(second).toEqual({
      start: 8, end: 15, currentLabel: 'HEAD', incomingLabel: 'feature', current: ['ours 2'], base: ['base 2'], incoming: ['theirs 2a', 'theirs 2b'],
    })
    expect(first !== undefined && second !== undefined && sameConflict(first, first) && !sameConflict(first, second)).toBe(true)
  })

  it('keeps the chosen side, drops the base and every marker, and leaves the rest alone', () => {
    const once = resolveConflict(TWO, 0, 'current')
    expect(parseConflicts(once)).toHaveLength(1)
    expect(resolveConflict(once, 0, 'both')).toBe('top\nours 1\nmiddle\nours 2\ntheirs 2a\ntheirs 2b\nbottom\n')
    expect(resolveConflict(TWO, 1, 'incoming')).toContain('middle\ntheirs 2a\ntheirs 2b\nbottom\n')
    expect(() => resolveConflict(TWO, 2, 'current')).toThrow(ConflictChangedError)
  })

  it('keeps carriage returns and the missing final newline', () => {
    const crlf = 'a\r\n<<<<<<< HEAD\r\nx\r\n=======\r\ny\r\n>>>>>>> b\r\nz'
    expect(parseConflicts(crlf)[0]).toMatchObject({ current: ['x'], incoming: ['y'], incomingLabel: 'b' })
    expect(resolveConflict(crlf, 0, 'incoming')).toBe('a\r\ny\r\nz')
  })

  it('ignores an unclosed region, restarts at a nested opening, and needs exactly seven marker characters', () => {
    expect(parseConflicts('<<<<<<< a\nx\n=======\ny\n')).toEqual([])
    expect(parseConflicts('<<<<<<<< a\nx\n=======\ny\n>>>>>>> b\n')).toEqual([])
    const restarted = parseConflicts('<<<<<<< a\nstray\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> b\n')
    expect(restarted).toEqual([{ start: 3, end: 7, currentLabel: 'HEAD', incomingLabel: 'b', current: ['x'], incoming: ['y'] }])
  })

  it('adds kept paths and removes deleted ones, refusing unsafe paths', () => {
    expect(markResolvedPlan([{ path: 'a.txt' }, { path: 'gone.txt', remove: true }]))
      .toEqual([['add', '--', 'a.txt'], ['rm', '--quiet', '--', 'gone.txt']])
    expect(() => markResolvedPlan([{ path: '../x' }])).toThrow(UnsafeRepositoryPathError)
  })
})

describe('a real merge with two conflicts (AC-6)', { timeout: 60_000 }, () => {
  it('resolves current for the first and both for the second, then marks the file resolved', async () => {
    const repo = await realpath(await scratchDir('squid-scm-conflicts-', cleanups))
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'core.autocrlf', 'false')
    const lines = (one: string, two: string) => `${['a', one, 'b', 'c', 'd', 'e', 'f', 'g', two, 'h'].join('\n')}\n`
    await writeFile(join(repo, 'f.txt'), lines('1', '2'))
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'base')
    git(repo, 'checkout', '-q', '-b', 'feature')
    await writeFile(join(repo, 'f.txt'), lines('theirs-1', 'theirs-2'))
    git(repo, 'commit', '-q', '-am', 'theirs')
    git(repo, 'checkout', '-q', 'main')
    await writeFile(join(repo, 'f.txt'), lines('ours-1', 'ours-2'))
    git(repo, 'commit', '-q', '-am', 'ours')
    expect(() => git(repo, 'merge', '-q', 'feature')).toThrow()
    const text = await readFile(join(repo, 'f.txt'), 'utf8')
    expect(parseConflicts(text).map(region => [region.current, region.incoming])).toEqual([[['ours-1'], ['theirs-1']], [['ours-2'], ['theirs-2']]])
    const resolved = resolveConflict(resolveConflict(text, 0, 'current'), 0, 'both')
    expect(resolved).toBe(lines('ours-1', 'ours-2\ntheirs-2'))
    await writeFile(join(repo, 'f.txt'), resolved)
    for (const args of markResolvedPlan([{ path: 'f.txt' }])) git(repo, ...args)
    expect(git(repo, 'status', '--porcelain')).toBe('M  f.txt\n')
  })
})
