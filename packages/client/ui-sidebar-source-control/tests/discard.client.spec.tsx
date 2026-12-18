// @vitest-environment jsdom
/**
 * specs/workspace/0006 AC-7: a discard that includes untracked files names
 * how many are deleted and that it cannot be undone; Cancel changes nothing.
 */
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { en } from '../src/client/locales.ts'
import { abortMounts, mount, REPOSITORY, settle } from './harness.tsx'

afterEach(() => {
  cleanup()
  abortMounts()
})

function rowAction(row: string, action: string): HTMLElement {
  const item = screen.getByRole('treeitem', { name: row })
  const button = within(item).getAllByRole('button').find(element => element.getAttribute('data-scm-action') === action)
  if (button === undefined) throw new Error(`no ${action} on ${row}`)
  return button
}

describe('discard confirmation (AC-7)', () => {
  it('names the untracked file it deletes, says it cannot be undone, and Cancel runs nothing', async () => {
    const { operations } = mount()
    await settle()
    fireEvent.click(rowAction('notes.txt, Untracked, Changes', 'discard'))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Discard changes in notes.txt?')).toBeTruthy()
    expect(within(dialog).getByText(en['discard.deleteOne'])).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: en['discard.delete'] })).toBeTruthy()
    const cancel = dialog.querySelector<HTMLElement>('[data-scm-dialog-cancel]')
    if (cancel === null) throw new Error('no Cancel')
    fireEvent.click(cancel)
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(operations).toEqual([])
  })

  it('runs one discard for the whole group, telling tracked from untracked paths, after Confirm', async () => {
    const { operations } = mount()
    await settle()
    fireEvent.click(rowAction('Changes, 2 changes', 'discard'))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Discard changes in 2 files?')).toBeTruthy()
    expect(within(dialog).getByText(en['discard.mixedOne'])).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: en['discard.confirm'] }))
    await settle()
    expect(operations).toEqual([{
      kind: 'discard',
      paths: [{ path: 'src/b.ts', untracked: false }, { path: 'notes.txt', untracked: true }],
    }])
  })

  it('confirms a tracked-only discard without a deletion warning, from the Delete key', async () => {
    mount()
    await settle()
    const row = screen.getByRole('treeitem', { name: 'src/b.ts, Modified, Changes' })
    row.focus()
    fireEvent.keyDown(row, { key: 'Delete' })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(en['discard.restore'])).toBeTruthy()
    expect(REPOSITORY.groups.workingTree).toHaveLength(2)
  })
})
