import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@squidharness/cordis'
import SessionStore from '@squidharness/squid-session'
import Storage from '@squidharness/squid-storage'
import { DomainFacility } from '@squidharness/squid-storage-domain'
import WorkspaceRegistry from '@squidharness/squid-workspace'
import WorkspaceController from '../src/index.ts'
import { WorkspaceGitStates } from '../src/git-states.ts'
import type { WorkspaceFollowFrame, WorkspaceGitState } from '../src/types.ts'
import { MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'

const roots: Context[] = []
const tempDirs: string[] = []

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(roots.splice(0).map(ctx => ctx.fiber.dispose()))
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function harness() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'squid-workspace-feed-')))
  tempDirs.push(root)
  const ctx = new Context()
  roots.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend())
  const storageDomain = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', storageDomain)
  ctx.provide('storageDomain', storageDomain)
  ctx.provide('sessionPersistence', { list: () => Promise.resolve([]) } as never)
  await ctx.plugin(WorkspaceRegistry)
  const dispose = (): void => {}
  ctx.provide('typert', {
    lookups: { configure: () => dispose },
    contexts: { configureHost: () => dispose },
  } as never)
  const controller = new WorkspaceController(ctx, { documentsDirectory: root })
  return { controller, ctx, root }
}

function repository(root: string, name: string, branch: string): string {
  const folder = join(root, name)
  mkdirSync(join(folder, '.git'), { recursive: true })
  setBranch(folder, branch)
  return folder
}

function setBranch(folder: string, branch: string): void {
  writeFileSync(join(folder, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`)
}

async function nextFrame(iterator: AsyncIterator<WorkspaceFollowFrame>): Promise<WorkspaceFollowFrame> {
  const next = await iterator.next()
  if (next.done === true) throw new Error('Workspace stream ended before the expected frame')
  return next.value
}

/** Let the interval's file reads and publication settle. */
async function settleReads(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise(resolve => setImmediate(resolve))
}

describe('Workspace feed git state', () => {
  it('AC-5: publishes a branch change within 5 seconds and nothing for an unchanged state', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { controller, root } = await harness()
    const folder = repository(root, 'repo', 'main')
    const plain = join(root, 'plain')
    mkdirSync(plain)
    const { workspace } = await controller.create({ path: folder })
    await controller.create({ path: plain })

    const abort = new AbortController()
    const iterator = controller.follow(abort.signal)[Symbol.asyncIterator]()
    try {
      const baseline = await nextFrame(iterator)
      expect(baseline).toMatchObject({ type: 'baseline' })
      const items = baseline.type === 'baseline' ? baseline.value.items : []
      expect(items.find(item => item.path === folder)?.git).toEqual({ kind: 'branch', name: 'main' })
      expect(items.find(item => item.path === plain)).not.toHaveProperty('git')

      // Unchanged state: one refresh interval publishes nothing.
      vi.advanceTimersByTime(3_000)
      await settleReads()

      setBranch(folder, 'topic')
      vi.advanceTimersByTime(3_000)
      await expect(nextFrame(iterator)).resolves.toMatchObject({
        type: 'upsert',
        workspace: { workspaceId: workspace.workspaceId, git: { kind: 'branch', name: 'topic' } },
      })

      // Command echoes carry the cached state, so a rename keeps the chip.
      await expect(controller.rename({ workspaceId: workspace.workspaceId, title: 'renamed' }))
        .resolves.toMatchObject({ workspace: { git: { kind: 'branch', name: 'topic' } } })
      await expect(nextFrame(iterator)).resolves.toMatchObject({
        type: 'upsert', workspace: { title: 'renamed', git: { kind: 'branch', name: 'topic' } },
      })

      // Leaving the repository state publishes the row without `git`.
      rmSync(join(folder, '.git'), { recursive: true, force: true })
      vi.advanceTimersByTime(3_000)
      const removed = await nextFrame(iterator)
      expect(removed).toMatchObject({ type: 'upsert', workspace: { workspaceId: workspace.workspaceId } })
      expect(removed.type === 'upsert' ? removed.workspace : {}).not.toHaveProperty('git')
    } finally {
      abort.abort()
      await iterator.return?.()
    }
  })
})

describe('WorkspaceGitStates', () => {
  it('keeps the last state when a read is slow and forgets unlisted Workspaces', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let answer: Promise<WorkspaceGitState | undefined> = Promise.resolve({ kind: 'branch', name: 'main' })
    const states = new WorkspaceGitStates(() => answer)
    const row = { id: 'w1', path: '/w1' } as never
    await expect(states.refresh([row])).resolves.toEqual(['w1'])
    expect(states.get('w1')).toEqual({ kind: 'branch', name: 'main' })

    answer = new Promise(() => {})
    const slow = states.refresh([row])
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(slow).resolves.toEqual([])
    expect(states.get('w1')).toEqual({ kind: 'branch', name: 'main' })

    await expect(states.refresh([])).resolves.toEqual([])
    expect(states.get('w1')).toBeUndefined()
  })
})
