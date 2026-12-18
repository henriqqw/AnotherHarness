/**
 * specs/workspace/0006 AC-13: operations on one repository run one at a time
 * in arrival order, and a foreign `index.lock` is reported as
 * `scm/index-locked` with the lock file left in place.
 */
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RepositoryQueue, runOperation, ScmOperationError, stageArgs } from '../src/index.ts'
import { git, realRunner, scratchDir } from './support.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

describe('repository queue (AC-13)', () => {
  it('starts the second operation only after the first settles, even when the first fails', async () => {
    const queue = new RepositoryQueue()
    const log: string[] = []
    let release: (() => void) | undefined
    const first = queue.run('/repo', async () => {
      log.push('first:start')
      await new Promise<void>((resolve) => { release = resolve })
      log.push('first:end')
      throw new Error('first failed')
    })
    const second = queue.run('/repo', async () => {
      log.push('second')
      return 2
    })
    const other = queue.run('/other', async () => {
      log.push('other')
      return 3
    })
    await expect(other).resolves.toBe(3)
    await Promise.resolve()
    expect(log).toEqual(['first:start', 'other'])
    expect(queue.busy('/repo')).toBe(true)
    release?.()
    await expect(first).rejects.toThrow('first failed')
    await expect(second).resolves.toBe(2)
    expect(log).toEqual(['first:start', 'other', 'first:end', 'second'])
    await Promise.resolve()
    await Promise.resolve()
    expect(queue.busy('/repo')).toBe(false)
  })

  it('reports a foreign index lock and leaves the lock file alone', async () => {
    const repo = await realpath(await scratchDir('squid-scm-lock-', cleanups))
    git(repo, 'init', '-q', '-b', 'main')
    await writeFile(join(repo, 'a.txt'), 'a\n')
    const lock = join(repo, '.git', 'index.lock')
    await writeFile(lock, 'held by another process')
    const error = await runOperation(realRunner(), repo, stageArgs([{ path: 'a.txt' }]), { signal: new AbortController().signal })
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ScmOperationError)
    expect(error instanceof ScmOperationError ? error.code : undefined).toBe('scm/index-locked')
    expect(await readFile(lock, 'utf8')).toBe('held by another process')
  })
})
