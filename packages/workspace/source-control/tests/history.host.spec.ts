/**
 * specs/workspace/0007 AC-1 and AC-2 (library half): a branch's history with
 * its upstream's, which commits are incoming and outgoing, a commit's changed
 * paths, and the comparison of a commit's file with its first parent. Every
 * read is local: no command reaches the remote.
 */
import { realpath, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AHEAD_BEHIND_ARGS, commitFilesArgs, GIT_READ_ENV, historyArgs, isCommitHash, parseAheadBehind, parseCommitFiles, parseHistory,
  readFileDiff, UnsafeRepositoryPathError,
} from '../src/index.ts'
import { git, realRunner, scratchDir } from './support.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

const signal = new AbortController().signal
const OPTIONS = { maxFileBytes: 1024 * 1024, diffTimeoutMs: 1000 }
const TRANSPORT = new Set(['fetch', 'pull', 'push', 'ls-remote', 'clone'])

async function commit(repo: string, file: string, text: string, message: string): Promise<void> {
  await writeFile(join(repo, file), text)
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', message)
}

/** A clone 2 commits ahead of and 3 commits behind its upstream, already fetched. */
async function divergedClone(): Promise<string> {
  const base = await realpath(await scratchDir('squid-scm-history-', cleanups))
  const remote = join(base, 'remote.git')
  git(base, 'init', '-q', '--bare', '-b', 'main', remote)
  const theirs = join(base, 'theirs')
  git(base, 'clone', '-q', remote, theirs)
  git(theirs, 'config', 'core.autocrlf', 'false')
  await commit(theirs, 'a.txt', 'one\n', 'init')
  git(theirs, 'push', '-q', 'origin', 'HEAD:main')
  const mine = join(base, 'mine')
  git(base, 'clone', '-q', remote, mine)
  git(mine, 'config', 'core.autocrlf', 'false')
  for (const n of [1, 2, 3]) await commit(theirs, `theirs-${n}.txt`, `${n}\n`, `theirs ${n}`)
  git(theirs, 'push', '-q')
  for (const n of [1, 2]) await commit(mine, `mine-${n}.txt`, `${n}\n`, `mine ${n}`)
  git(mine, 'fetch', '-q')
  return mine
}

describe('history parsing', () => {
  it('reads every field, keeps a subject that holds the separator, and strips the HEAD arrow from refs', () => {
    const a = 'a'.repeat(40)
    const b = 'b'.repeat(40)
    const stdout = `${a}\x1f${b}\x1ft\x1f2026-12-17T10:00:00+00:00\x1fHEAD -> main, origin/main, tag: v1\x1fFix \x1f parsing\0`
      + `${b}\x1f\x1ft\x1f2026-12-16T10:00:00+00:00\x1f\x1finit\0`
    expect(parseHistory(stdout)).toEqual([
      { hash: a, parents: [b], author: 't', date: '2026-12-17T10:00:00+00:00', subject: 'Fix \x1f parsing', refs: ['main', 'origin/main', 'tag: v1'] },
      { hash: b, parents: [], author: 't', date: '2026-12-16T10:00:00+00:00', subject: 'init', refs: [] },
    ])
  })

  it('keeps the signature program off and joins the upstream only when there is one', () => {
    expect(historyArgs({ limit: 51, skip: 0 }, false)).toContain('--no-show-signature')
    expect(historyArgs({ limit: 51, skip: 0 }, false)).not.toContain('@{upstream}')
    expect(historyArgs({ limit: 51, skip: 50 }, true)).toEqual(expect.arrayContaining(['--skip=50', 'HEAD', '@{upstream}']))
  })

  it('reads renames with their source and refuses abbreviated commit names', () => {
    expect(parseCommitFiles('M\0a.txt\0R100\0old.txt\0new.txt\0A\0b.txt\0')).toEqual([
      { path: 'a.txt', status: 'modified' },
      { path: 'new.txt', origPath: 'old.txt', status: 'renamed' },
      { path: 'b.txt', status: 'added' },
    ])
    expect(isCommitHash('abc1234')).toBe(false)
    expect(() => commitFilesArgs('abc1234', undefined)).toThrow()
  })
})

// Clones, commits and fetches spawn many git processes, which takes seconds on Windows.
describe('Graph reads (AC-1, AC-2)', { timeout: 60_000 }, () => {
  it('lists the branch with its upstream, marks 3 incoming and 2 outgoing commits, and reaches no remote', async () => {
    const mine = await divergedClone()
    const runner = realRunner()
    const run = (args: readonly string[]) => runner.run(args, { cwd: mine, env: GIT_READ_ENV, signal })
    const log = await run(historyArgs({ limit: 50, skip: 0 }, true))
    const commits = parseHistory(log.stdout)
    expect(commits.map(entry => entry.subject).sort()).toEqual(['init', 'mine 1', 'mine 2', 'theirs 1', 'theirs 2', 'theirs 3'])
    expect(commits.find(entry => entry.subject === 'mine 2')?.refs).toContain('main')
    expect(commits.find(entry => entry.subject === 'theirs 3')?.refs).toContain('origin/main')
    const { incoming, outgoing } = parseAheadBehind((await run(AHEAD_BEHIND_ARGS)).stdout, 100)
    const subjectOf = (hash: string) => commits.find(entry => entry.hash === hash)?.subject
    expect(incoming.map(subjectOf)).toEqual(['theirs 3', 'theirs 2', 'theirs 1'])
    expect(outgoing.map(subjectOf)).toEqual(['mine 2', 'mine 1'])
    expect(runner.calls.filter(argv => argv.some(arg => TRANSPORT.has(arg)))).toEqual([])
  })

  it('lists a commit\'s files against its first parent, a root commit\'s as added, and compares a file across the commit', async () => {
    const repo = await realpath(await scratchDir('squid-scm-commit-', cleanups))
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'core.autocrlf', 'false')
    const lines = Array.from({ length: 12 }, (_, n) => `line ${n}`)
    await commit(repo, 'a.txt', `${lines.join('\n')}\n`, 'init')
    const root = git(repo, 'rev-parse', 'HEAD').trim()
    await writeFile(join(repo, 'a.txt'), `${lines.map(line => line === 'line 5' ? 'LINE 5' : line).join('\n')}\n`)
    await rename(join(repo, 'a.txt'), join(repo, 'b.txt'))
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'rename')
    const head = git(repo, 'rev-parse', 'HEAD').trim()
    const runner = realRunner()
    const run = (args: readonly string[]) => runner.run(args, { cwd: repo, env: GIT_READ_ENV, signal })
    expect(parseCommitFiles((await run(commitFilesArgs(head, root))).stdout)).toEqual([
      { path: 'b.txt', origPath: 'a.txt', status: 'renamed' },
    ])
    expect(parseCommitFiles((await run(commitFilesArgs(root, undefined))).stdout)).toEqual([{ path: 'a.txt', status: 'added' }])
    const unused = () => Promise.reject(new Error('a commit comparison reads no working file'))
    const diff = await readFileDiff(runner, repo, { path: 'b.txt', origPath: 'a.txt', side: 'commit', commit: head }, unused, OPTIONS, signal)
    expect(diff.kind === 'text' && diff.hunks.flatMap(hunk => hunk.lines).filter(line => !line.startsWith(' '))).toEqual(['-line 5', '+LINE 5'])
    const added = await readFileDiff(runner, repo, { path: 'a.txt', side: 'commit', commit: root }, unused, OPTIONS, signal)
    expect(added.kind === 'text' && { before: added.before, after: added.after }).toEqual({ before: false, after: true })
    await expect(readFileDiff(runner, repo, { path: 'a.txt', side: 'commit', commit: 'HEAD' }, unused, OPTIONS, signal))
      .rejects.toBeInstanceOf(UnsafeRepositoryPathError)
  })
})
