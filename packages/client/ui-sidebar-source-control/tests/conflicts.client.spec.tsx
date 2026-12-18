// @vitest-environment jsdom
/**
 * specs/workspace/0007 AC-6 (view half) and part of AC-9: a Merge Changes
 * comparison lists each conflict with Accept Current, Accept Incoming and
 * Accept Both, offers Mark as Resolved once no markers remain, and offers
 * Keep File and Delete File for a file one side deleted; every action is a
 * named button, and Delete asks first.
 */
import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ScmConflict, ScmConflictRead, ScmConflictRegion, ScmSnapshot } from '@squidharness/squid-api-source-control/types'
import { en } from '../src/client/locales.ts'
import { dialogCancel, mountDiff, press } from './diff-harness.tsx'
import { REPOSITORY, settle } from './harness.tsx'

afterEach(() => { cleanup() })

const FIRST: ScmConflictRegion = { start: 2, end: 6, currentLabel: 'HEAD', incomingLabel: 'feature', current: ['ours'], incoming: ['theirs'] }
const SECOND: ScmConflictRegion = { start: 9, end: 13, currentLabel: '', incomingLabel: '', current: ['a'], incoming: ['b', 'c'] }

function merging(conflict: ScmConflict): ScmSnapshot {
  return { ...REPOSITORY, groups: { ...REPOSITORY.groups, merge: [{ path: 'src/m.ts', status: 'conflicted', conflict }] } }
}

function mount(conflict: ScmConflict, conflictReads: readonly ScmConflictRead[], options: { trusted?: boolean } = {}) {
  return mountDiff({ side: 'merge', path: 'src/m.ts', snapshot: merging(conflict), conflictReads, ...options })
}

describe('conflict actions in a Merge Changes comparison', () => {
  it('lists each conflict with both sides, resolves one, then marks the file resolved (AC-6)', async () => {
    const { operations, stop } = mount('UU', [
      { kind: 'conflicts', regions: [FIRST, SECOND] }, { kind: 'conflicts', regions: [SECOND] }, { kind: 'conflicts', regions: [] },
    ])
    await settle()
    const first = screen.getByRole('region', { name: 'Conflict 1, lines 2–6' })
    expect(within(first).getByText('Current (HEAD)')).toBeTruthy()
    expect(within(first).getByText('Incoming (feature)')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Conflict 2, lines 9–13' })).getByText(en['conflict.incomingPlain'])).toBeTruthy()
    await press(screen.getByRole('button', { name: 'Accept Current for conflict 1' }))
    expect(operations).toEqual([{ kind: 'resolveConflict', resolution: { path: 'src/m.ts', index: 0, choice: 'current', shown: FIRST } }])
    await press(screen.getByRole('button', { name: 'Accept Both for conflict 1' }))
    expect(operations.at(-1)).toEqual({ kind: 'resolveConflict', resolution: { path: 'src/m.ts', index: 0, choice: 'both', shown: SECOND } })
    expect(screen.getByText(en['conflict.none'])).toBeTruthy()
    await press(screen.getByRole('button', { name: en['conflict.markResolved'] }))
    expect(operations.at(-1)).toEqual({ kind: 'markResolved', targets: [{ path: 'src/m.ts' }] })
    stop()
  })

  it('asks for trust before the first choice in an untrusted repository', async () => {
    const { operations, stop } = mount('UU', [{ kind: 'conflicts', regions: [FIRST] }], { trusted: false })
    await settle()
    await press(screen.getByRole('button', { name: 'Accept Incoming for conflict 1' }))
    expect(operations).toEqual([])
    await press(screen.getByRole('button', { name: en['trust.confirm'] }))
    expect(operations.map(operation => operation.kind)).toEqual(['trust', 'resolveConflict'])
    stop()
  })

  it('says markers remain when Git is asked to mark a file still holding them', async () => {
    const { stop } = mountDiff({
      side: 'merge', path: 'src/m.ts', snapshot: merging('AA'), conflictReads: [{ kind: 'binary' }],
      results: [{ ok: false, code: 'scm/markers-remain', message: 'src/m.ts still has conflict markers.' }],
    })
    await settle()
    await press(screen.getByRole('button', { name: en['conflict.markResolved'] }))
    expect(screen.getByRole('alert').textContent).toBe(en['conflict.markersRemain'])
    stop()
  })

  it('keeps or deletes a file one side deleted, asking before Delete', async () => {
    const { operations, stop } = mount('DU', [{ kind: 'missing' }])
    await settle()
    expect(screen.queryByRole('button', { name: en['conflict.markResolved'] })).toBeNull()
    await press(screen.getByRole('button', { name: en['conflict.delete'] }))
    await press(dialogCancel())
    expect(operations).toEqual([])
    await press(screen.getByRole('button', { name: en['conflict.delete'] }))
    await press(within(screen.getByRole('dialog')).getByRole('button', { name: en['conflict.delete'] }))
    expect(operations).toEqual([{ kind: 'markResolved', targets: [{ path: 'src/m.ts', remove: true }] }])
    await press(screen.getByRole('button', { name: en['conflict.keep'] }))
    expect(operations.at(-1)).toEqual({ kind: 'markResolved', targets: [{ path: 'src/m.ts' }] })
    stop()
  })

  it('shows nothing once the path has left Merge Changes', async () => {
    const { conflicts, stop } = mountDiff({ side: 'merge', path: 'src/m.ts', conflictReads: [{ kind: 'conflicts', regions: [FIRST] }] })
    await settle()
    expect(conflicts).not.toHaveBeenCalled()
    expect(screen.queryByRole('group', { name: en['conflict.list'] })).toBeNull()
    stop()
  })
})
