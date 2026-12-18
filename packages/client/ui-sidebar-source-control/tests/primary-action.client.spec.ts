/**
 * specs/workspace/0006 AC-9: the primary button reads Commit, Publish Branch,
 * Sync Changes ↓n ↑m or a disabled Commit, from the snapshot.
 */
import { describe, expect, it } from 'vitest'
import type { ScmRepositoryStatus } from '@squidharness/squid-api-source-control/types'
import { primaryActionOf } from '../src/client/model.ts'

const CLEAN: ScmRepositoryStatus = {
  kind: 'repository',
  root: '/work/app',
  head: { kind: 'branch', name: 'main', upstream: 'origin/main', ahead: 0, behind: 0 },
  stashCount: 0,
  truncated: false,
  groups: { merge: [], index: [], workingTree: [] },
}

describe('primary action (AC-9)', () => {
  it('commits when there are changes', () => {
    const status = { ...CLEAN, groups: { ...CLEAN.groups, workingTree: [{ path: 'a.ts', status: 'modified' as const }] } }
    expect(primaryActionOf(status)).toEqual({ kind: 'commit', enabled: true })
  })

  it('publishes a clean branch without an upstream', () => {
    expect(primaryActionOf({ ...CLEAN, head: { kind: 'branch', name: 'topic' } })).toEqual({ kind: 'publish', branch: 'topic' })
  })

  it('syncs a clean branch that is ahead or behind, with both counts', () => {
    expect(primaryActionOf({ ...CLEAN, head: { ...CLEAN.head, ahead: 2, behind: 1 } as ScmRepositoryStatus['head'] }))
      .toEqual({ kind: 'sync', behind: 1, ahead: 2 })
  })

  it('offers a disabled Commit when there is nothing at all', () => {
    expect(primaryActionOf(CLEAN)).toEqual({ kind: 'commit', enabled: false })
    expect(primaryActionOf({ ...CLEAN, head: { kind: 'detached', commit: 'abc1234' } })).toEqual({ kind: 'commit', enabled: false })
    expect(primaryActionOf({ ...CLEAN, head: { kind: 'unborn', name: 'main' } })).toEqual({ kind: 'commit', enabled: false })
  })
})
