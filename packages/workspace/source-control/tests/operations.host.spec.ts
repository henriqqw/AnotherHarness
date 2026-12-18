/**
 * specs/workspace/0006 AC-6: a selection is staged, unstaged or discarded with
 * one git command, every path after `--`, and unsafe paths are refused before
 * any command runs. Also the command builders for checkout, push and stash,
 * the ref list parser, the trust store, and credential redaction.
 */
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  checkedPaths, checkoutArgs, commitCommand, discardPlan, failureText, isBranchName, parseRefs, pushArgs, redactCredentials,
  runOperation, ScmOperationError, stageArgs, stashArgs, TrustStore, UnsafeRepositoryPathError, unstageArgs,
} from '../src/index.ts'
import { git, realRunner, scratchDir } from './support.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

const signal = new AbortController().signal

async function repository(): Promise<string> {
  const repo = await realpath(await scratchDir('squid-scm-ops-', cleanups))
  git(repo, 'init', '-q', '-b', 'main')
  // Keep line endings as written, whatever the machine's core.autocrlf says.
  git(repo, 'config', 'core.autocrlf', 'false')
  await writeFile(join(repo, 'a.txt'), 'one\n')
  await writeFile(join(repo, 'b.txt'), 'one\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')
  return repo
}

const porcelain = (repo: string) => git(repo, 'status', '--porcelain=v1').split('\n').filter(line => line !== '').sort()

describe('one command per selection (AC-6)', () => {
  it('stages, unstages and discards a selection with one command each, paths after --', async () => {
    const repo = await repository()
    await writeFile(join(repo, 'a.txt'), 'two\n')
    await writeFile(join(repo, 'b.txt'), 'two\n')
    await writeFile(join(repo, '-n.txt'), 'new\n')
    const runner = realRunner()
    const entries = [{ path: 'a.txt' }, { path: 'b.txt' }, { path: '-n.txt' }]
    await runOperation(runner, repo, stageArgs(entries), { signal })
    expect(runner.calls).toEqual([['add', '-A', '--', 'a.txt', 'b.txt', '-n.txt']])
    expect(porcelain(repo)).toEqual(['A  -n.txt', 'M  a.txt', 'M  b.txt'])
    await runOperation(runner, repo, unstageArgs(entries, false), { signal })
    expect(runner.calls[1]).toEqual(['restore', '--staged', '--', 'a.txt', 'b.txt', '-n.txt'])
    expect(porcelain(repo)).toEqual([' M a.txt', ' M b.txt', '?? -n.txt'])
    const plan = discardPlan([{ path: 'a.txt', untracked: false }, { path: 'b.txt', untracked: false }, { path: '-n.txt', untracked: true }])
    expect(plan).toEqual([['restore', '--worktree', '--', 'a.txt', 'b.txt'], ['clean', '-f', '-d', '-q', '--', '-n.txt']])
    for (const args of plan) await runOperation(runner, repo, args, { signal })
    expect(porcelain(repo)).toEqual([])
    expect(await readFile(join(repo, 'a.txt'), 'utf8')).toBe('one\n')
  })

  it('unstages before the first commit with rm --cached, and a rename with both paths', async () => {
    const repo = await realpath(await scratchDir('squid-scm-ops-', cleanups))
    git(repo, 'init', '-q', '-b', 'main')
    await writeFile(join(repo, 'x.txt'), 'x\n')
    git(repo, 'add', 'x.txt')
    await runOperation(realRunner(), repo, unstageArgs([{ path: 'x.txt' }], true), { signal })
    expect(porcelain(repo)).toEqual(['?? x.txt'])
    expect(unstageArgs([{ path: 'new.txt', origPath: 'old.txt' }], false)).toEqual(['restore', '--staged', '--', 'new.txt', 'old.txt'])
  })

  it('refuses unsafe paths before any command', () => {
    for (const path of ['../outside.txt', '/etc/passwd', '.git/config', 'a/../../b', '']) {
      expect(() => stageArgs([{ path }])).toThrow(UnsafeRepositoryPathError)
      expect(() => discardPlan([{ path, untracked: true }])).toThrow(UnsafeRepositoryPathError)
    }
    expect(() => unstageArgs([{ path: 'ok.txt', origPath: '../x' }], false)).toThrow(UnsafeRepositoryPathError)
    expect(() => checkedPaths([])).toThrow(UnsafeRepositoryPathError)
    expect(checkedPaths(['dir/', 'a', 'a'])).toEqual(['dir/', 'a'])
  })

  it('turns a failed command into a code and a redacted message', async () => {
    const repo = await repository()
    const error = await runOperation(realRunner(), repo, ['restore', '--', 'missing.txt'], { signal }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ScmOperationError)
    expect(error instanceof ScmOperationError ? error.code : undefined).toBe('scm/failed')
    expect(error instanceof Error ? error.message : '').toMatch(/missing\.txt/)
    expect(failureText({ stdout: '', stderr: 'hint: try this\nfatal: bad\n' })).toBe('fatal: bad')
  })
})

describe('command builders', () => {
  it('puts the commit message on standard input and keeps the last one on an empty amend', () => {
    expect(commitCommand({ message: '-m "x"\n\nbody' })).toEqual({ args: ['commit', '-F', '-'], stdin: '-m "x"\n\nbody' })
    expect(commitCommand({ message: 'fix', amend: true })).toEqual({ args: ['commit', '--amend', '-F', '-'], stdin: 'fix' })
    expect(commitCommand({ message: '  ', amend: true })).toEqual({ args: ['commit', '--amend', '--no-edit'] })
    expect(() => commitCommand({ message: ' ' })).toThrow(ScmOperationError)
  })

  it('builds checkouts, pushes and stashes, refusing names Git would read as options', () => {
    expect(checkoutArgs({ kind: 'local', name: 'feature/x' })).toEqual(['switch', '--no-guess', 'feature/x'])
    expect(checkoutArgs({ kind: 'remote', name: 'origin/main' })).toEqual(['switch', '--track', 'origin/main'])
    expect(checkoutArgs({ kind: 'detached', ref: 'v1.0' })).toEqual(['switch', '--detach', 'v1.0'])
    expect(checkoutArgs({ kind: 'create', name: 'new', from: 'origin/main' })).toEqual(['switch', '-c', 'new', 'origin/main'])
    for (const name of ['-f', '--orphan', 'a..b', 'a b', 'x.lock', 'a/', '@', 'a~1', '']) {
      expect(isBranchName(name)).toBe(false)
      expect(() => checkoutArgs({ kind: 'create', name })).toThrow(ScmOperationError)
    }
    expect(pushArgs()).toEqual(['push'])
    expect(pushArgs({ remote: 'origin', branch: 'main' })).toEqual(['push', '-u', 'origin', 'main'])
    expect(() => pushArgs({ remote: '--force', branch: 'main' })).toThrow(ScmOperationError)
    expect(stashArgs(true)).toEqual(['stash', 'push', '--include-untracked'])
    expect(stashArgs(false)).toEqual(['stash', 'push'])
  })

  it('parses the branch picker refs, skipping a remote HEAD', () => {
    const out = [
      'refs/heads/main\0abc1234\0origin/main\0*',
      'refs/remotes/origin/HEAD\0abc1234\0\0 ',
      'refs/tags/v1\0def5678\0\0 ',
      'refs/remotes/origin/main\0abc1234\0\0 ',
      'refs/heads/dev\0aaa0000\0\0 ',
    ].join('\n')
    expect(parseRefs(out)).toEqual([
      { kind: 'local', name: 'main', commit: 'abc1234', upstream: 'origin/main', current: true },
      { kind: 'local', name: 'dev', commit: 'aaa0000' },
      { kind: 'remote', name: 'origin/main', commit: 'abc1234' },
      { kind: 'tag', name: 'v1', commit: 'def5678' },
    ])
  })

  it('removes credentials from messages', () => {
    expect(redactCredentials('fatal: unable to access \'https://user:ghp_abcdefghijklmnopqrstuv@github.com/a/b.git/\''))
      .toBe('fatal: unable to access \'https://[redacted]@github.com/a/b.git/\'')
    expect(redactCredentials('token glpat-abcdefghijklmnopqrst here')).toBe('token [redacted] here')
    expect(redactCredentials('Authorization: Bearer secret123')).toBe('Authorization: Bearer [redacted]')
  })
})

describe('trust store', () => {
  it('keeps decisions by opaque key in its file, and trusts nothing from a damaged file', async () => {
    const dir = await scratchDir('squid-scm-trust-', cleanups)
    const file = join(dir, 'trust.json')
    const io = {
      read: () => readFile(file, 'utf8').catch(() => undefined),
      write: (text: string) => writeFile(file, text),
    }
    const store = new TrustStore(io)
    expect(await store.isTrusted('workspace:1')).toBe(false)
    await store.trust('workspace:1')
    await store.trust('workspace:2')
    await store.revoke('workspace:2')
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ version: 1, trusted: ['workspace:1'] })
    expect(await new TrustStore(io).isTrusted('workspace:1')).toBe(true)
    await writeFile(file, '{broken')
    expect(await new TrustStore(io).isTrusted('workspace:1')).toBe(false)
    expect(await new TrustStore().isTrusted('workspace:1')).toBe(false)
  })
})
