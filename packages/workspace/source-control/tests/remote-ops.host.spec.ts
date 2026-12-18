/**
 * specs/workspace/0006 AC-10: a push the remote rejects as non-fast-forward is
 * `scm/push-rejected` (and nothing offers force), and a refused or missing
 * credential is `scm/auth-failed`. Also pull conflicts, a checkout that would
 * overwrite local changes, and publishing a branch, against a local bare remote.
 */
import { realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkoutArgs, classifyFailure, pushArgs, runOperation, ScmOperationError } from '../src/index.ts'
import { git, realRunner, scratchDir } from './support.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

const signal = new AbortController().signal
/** The test author's identity, for commits the runner makes. */
const IDENTITY = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }

async function codeOf(work: Promise<unknown>): Promise<string | undefined> {
  const error = await work.then(() => undefined, (caught: unknown) => caught)
  return error instanceof ScmOperationError ? error.code : undefined
}

/** A bare remote with one commit and two clones of it. */
async function remoteAndClones() {
  const base = await realpath(await scratchDir('squid-scm-remote-', cleanups))
  const remote = join(base, 'remote.git')
  git(base, 'init', '-q', '--bare', '-b', 'main', remote)
  const seed = join(base, 'seed')
  git(base, 'clone', '-q', remote, seed)
  await writeFile(join(seed, 'a.txt'), 'one\n')
  git(seed, 'add', '.')
  git(seed, 'commit', '-q', '-m', 'init')
  git(seed, 'push', '-q', 'origin', 'HEAD:main')
  const mine = join(base, 'mine')
  const theirs = join(base, 'theirs')
  git(base, 'clone', '-q', remote, mine)
  git(base, 'clone', '-q', remote, theirs)
  return { mine, theirs }
}

// Clones and pushes spawn many git processes, which takes seconds on Windows.
describe('remote operations (AC-10)', { timeout: 60_000 }, () => {
  it('reports a non-fast-forward push as push-rejected, and the pull that follows as a conflict', async () => {
    const { mine, theirs } = await remoteAndClones()
    await writeFile(join(theirs, 'a.txt'), 'theirs\n')
    git(theirs, 'commit', '-q', '-am', 'theirs')
    git(theirs, 'push', '-q')
    await writeFile(join(mine, 'a.txt'), 'mine\n')
    git(mine, 'commit', '-q', '-am', 'mine')
    const runner = realRunner(IDENTITY)
    expect(await codeOf(runOperation(runner, mine, pushArgs(), { signal }))).toBe('scm/push-rejected')
    expect(runner.calls.flat()).not.toContain('--force')
    expect(await codeOf(runOperation(runner, mine, ['-c', 'pull.rebase=false', 'pull'], { signal }))).toBe('scm/conflict')
  })

  it('publishes a branch with -u, and refuses a checkout that would overwrite local changes', async () => {
    const { mine } = await remoteAndClones()
    const runner = realRunner(IDENTITY)
    await runOperation(runner, mine, checkoutArgs({ kind: 'create', name: 'topic' }), { signal })
    await runOperation(runner, mine, pushArgs({ remote: 'origin', branch: 'topic' }), { signal })
    expect(git(mine, 'rev-parse', '--abbrev-ref', 'topic@{upstream}').trim()).toBe('origin/topic')
    await writeFile(join(mine, 'a.txt'), 'topic\n')
    git(mine, 'commit', '-q', '-am', 'topic')
    await writeFile(join(mine, 'a.txt'), 'dirty\n')
    expect(await codeOf(runOperation(runner, mine, checkoutArgs({ kind: 'local', name: 'main' }), { signal })))
      .toBe('scm/checkout-would-overwrite')
  })

  it('classifies credential failures from Git, credential helpers and SSH', () => {
    for (const stderr of [
      'remote: Invalid username or password.\nfatal: Authentication failed for \'https://example.com/a/b.git/\'',
      'fatal: could not read Username for \'https://example.com\': terminal prompts disabled',
      'git@example.com: Permission denied (publickey).\nfatal: Could not read from remote repository.',
      'fatal: unable to access \'https://example.com/a.git/\': The requested URL returned error: 403',
    ]) expect(classifyFailure({ stdout: '', stderr })).toBe('scm/auth-failed')
    expect(classifyFailure({
      stdout: '', stderr: 'fatal: The current branch topic has no upstream branch.\nTo push the current branch and set the remote as upstream',
    })).toBe('scm/no-upstream')
  })
})
