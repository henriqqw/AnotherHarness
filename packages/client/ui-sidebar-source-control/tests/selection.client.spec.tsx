// @vitest-environment jsdom
/**
 * specs/workspace/0007 AC-5 and the view half of AC-3 and AC-4: a Changes
 * comparison offers Stage Block and Discard Block on each hunk and acts on
 * picked lines; Discard asks first and Cancel changes nothing; stage asks for
 * trust when the repository has none; a comparison that changed reads again
 * and says so. Staged Changes offers Unstage; an untracked file offers nothing.
 */
import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ScmDiffHunk, ScmDiffResult } from '@squidharness/squid-api-source-control/types'
import { en } from '../src/client/locales.ts'
import { changedBetween, changedLines, selectionActions, selectionRequest, type ScmTextDiff } from '../src/client/selection.ts'
import { dialogCancel, mountDiff, press, type DiffMountOptions } from './diff-harness.tsx'
import { settle } from './harness.tsx'

afterEach(() => { cleanup() })

const FIRST: ScmDiffHunk = { oldStart: 1, oldLines: 4, newStart: 1, newLines: 4, lines: [' a', '-b', '+B', ' c', ' d'] }
const SECOND: ScmDiffHunk = { oldStart: 20, oldLines: 3, newStart: 20, newLines: 4, lines: [' x', '-y', '+Y', '+Z', ' w'] }

function textDiff(overrides: Partial<ScmTextDiff> = {}): ScmTextDiff {
  return { kind: 'text', path: 'src/b.ts', display: 'src/b.ts', before: true, after: true, coarse: false, hunks: [FIRST, SECOND], ...overrides }
}

function mount(options: Omit<DiffMountOptions, 'answer'> & { answer?: ScmDiffResult } = {}) {
  return mountDiff({ answer: textDiff(), ...options })
}

const click = press

describe('selection helpers', () => {
  it('offers stage and discard in Changes, unstage in Staged Changes, and nothing for untracked or renamed rows', () => {
    expect(selectionActions('working-tree', textDiff(), false)).toEqual(['stage', 'discard'])
    expect(selectionActions('working-tree', textDiff({ after: false }), false)).toEqual(['stage'])
    expect(selectionActions('working-tree', textDiff({ before: false }), false)).toEqual([])
    expect(selectionActions('working-tree', textDiff(), true)).toEqual([])
    expect(selectionActions('index', textDiff(), true)).toEqual(['unstage'])
    expect(selectionActions('merge', textDiff(), false)).toEqual([])
  })

  it('finds changed lines by side and number, extends over changes only, and sorts a request', () => {
    expect([...changedLines(SECOND)]).toEqual([['old:21', 1], ['new:21', 2], ['new:22', 3]])
    expect(changedBetween(SECOND, 3, 0)).toEqual([1, 2, 3])
    const request = selectionRequest({ path: 'src/b.ts' }, textDiff(), 'stage', new Map([[1, new Set([3, 1])], [0, new Set([2])]]))
    expect(request.selection.map(({ hunk, lines }) => [hunk, lines])).toEqual([[0, [2]], [1, [1, 3]]])
  })
})

describe('block and line actions in a comparison tab', () => {
  it('stages one block and reads the comparison again (AC-3)', async () => {
    const { diff, operations, stop } = mount()
    await settle()
    const reads = diff.mock.calls.length
    await click(screen.getByRole('button', { name: 'Stage Block at line 20' }))
    expect(operations).toEqual([{
      kind: 'applySelection', request: { path: 'src/b.ts', action: 'stage', selection: [{ hunk: 1, shown: SECOND }] },
    }])
    expect(diff.mock.calls.length).toBeGreaterThan(reads)
    stop()
  })

  it('picks lines, extends with Shift, and stages only the picked lines (AC-4)', async () => {
    const { operations, stop } = mount()
    await settle()
    await click(screen.getByRole('button', { name: 'Select removed line 21' }))
    await click(screen.getByRole('button', { name: 'Select added line 22' }), { shiftKey: true })
    expect(screen.getByRole('button', { name: 'Select added line 21' }).getAttribute('aria-pressed')).toBe('true')
    const bar = screen.getByRole('toolbar', { name: en['selection.toolbar'] })
    expect(bar.textContent).toContain('3 lines selected')
    await click(within(bar).getByRole('button', { name: en['selection.stageLines'] }))
    expect(operations).toEqual([{
      kind: 'applySelection', request: { path: 'src/b.ts', action: 'stage', selection: [{ hunk: 1, shown: SECOND, lines: [1, 2, 3] }] },
    }])
    expect(screen.queryByRole('toolbar', { name: en['selection.toolbar'] })).toBeNull()
    stop()
  })

  it('asks before discarding a block; Cancel changes nothing and Discard runs it (AC-5)', async () => {
    const { operations, stop } = mount()
    await settle()
    await click(screen.getByRole('button', { name: 'Discard Block at line 1' }))
    expect(screen.getByRole('dialog').textContent).toContain('Discard the selected changes in b.ts?')
    await click(dialogCancel())
    expect(operations).toEqual([])
    expect(screen.queryByRole('dialog')).toBeNull()
    await click(screen.getByRole('button', { name: 'Discard Block at line 1' }))
    await click(screen.getByRole('button', { name: en['discard.confirm'] }))
    expect(operations).toEqual([{
      kind: 'applySelection', request: { path: 'src/b.ts', action: 'discard', selection: [{ hunk: 0, shown: FIRST }] },
    }])
    stop()
  })

  it('asks for trust before staging in an untrusted repository, then stages', async () => {
    const { operations, stop } = mount({ trusted: false })
    await settle()
    await click(screen.getByRole('button', { name: 'Stage Block at line 1' }))
    expect(operations).toEqual([])
    await click(screen.getByRole('button', { name: en['trust.confirm'] }))
    expect(operations.map(operation => operation.kind)).toEqual(['trust', 'applySelection'])
    stop()
  })

  it('says the file changed when Git refuses the patch, and reads again', async () => {
    const { diff, stop } = mount({ results: [{ ok: false, code: 'scm/patch-failed', message: 'patch does not apply' }] })
    await settle()
    const reads = diff.mock.calls.length
    await click(screen.getByRole('button', { name: 'Stage Block at line 1' }))
    expect(screen.getByRole('alert').textContent).toBe(en['action.stale'])
    expect(diff.mock.calls.length).toBeGreaterThan(reads)
    stop()
  })

  it('offers Unstage in Staged Changes and no action for an untracked file', async () => {
    const staged = mount({ side: 'index' })
    await settle()
    expect(screen.getAllByRole('button', { name: /^Unstage Block at line/ })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /^Stage Block/ })).toBeNull()
    staged.stop()
    cleanup()
    const untracked = mount({ answer: textDiff({ before: false, hunks: [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, lines: ['+n'] }] }) })
    await settle()
    expect(screen.queryByRole('button', { name: /Block at line/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Select / })).toBeNull()
    untracked.stop()
  })
})
