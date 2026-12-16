// @vitest-environment jsdom
/** The ⋯ menu with its confirm step and the deferred removal behind an undo toast (spec client/0004 AC-10). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OverflowMenu, UNDO_HOLD_MS, UndoToast, useDeferredRemoval } from '../src/index.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
beforeEach(() => { vi.useFakeTimers() })

const CONFIRM = { title: 'Remove?', description: 'It goes away.', confirmLabel: 'Remove', cancelLabel: 'Cancel', closeLabel: 'Close' }

/** A list page: every item has a ⋯ menu whose Remove asks first and then defers its write. */
function List({ items, write }: { items: readonly string[]; write: (id: string) => void }) {
  const removal = useDeferredRemoval()
  return (
    <div>
      <ul>
        {items.filter(id => id !== removal.pending).map(id => (
          <li key={id} data-testid={`item-${id}`}>
            {id}
            <OverflowMenu
              label={`More for ${id}`}
              items={[{ id: 'rename', label: 'Rename' }, { id: 'remove', label: 'Remove', danger: true, confirm: CONFIRM }]}
              onSelect={(action) => { if (action === 'remove') removal.remove(id, () => { write(id) }) }}
            />
          </li>
        ))}
      </ul>
      <UndoToast removal={removal} text="Removed" undoLabel="Undo" />
    </div>
  )
}

function removeThroughMenu(id: string): void {
  fireEvent.click(screen.getByRole('button', { name: `More for ${id}` }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
}

describe('OverflowMenu', () => {
  it('selects a plain item at once and asks before an item with a confirm step', () => {
    const onSelect = vi.fn()
    render(<OverflowMenu label="More" items={[{ id: 'rename', label: 'Rename' }, { id: 'remove', label: 'Remove', icon: <svg />, disabled: false, confirm: { ...CONFIRM, description: undefined } }]} onSelect={onSelect} />)
    const trigger = screen.getByRole('button', { name: 'More' })
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    expect(onSelect).toHaveBeenLastCalledWith('rename')
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('dialog', { name: 'Remove?' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onSelect).toHaveBeenCalledTimes(1)
    fireEvent.click(trigger)
    fireEvent.click(trigger)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('dismisses the menu with Escape and the confirm dialog with its close button', () => {
    const onSelect = vi.fn()
    render(<OverflowMenu label="More" items={[{ id: 'remove', label: 'Remove', confirm: CONFIRM }]} onSelect={onSelect} />)
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('AC-10 hides the item behind an undo toast, and Undo restores it without writing', () => {
    const write = vi.fn()
    render(<List items={['a', 'b']} write={write} />)
    removeThroughMenu('a')
    expect(screen.queryByTestId('item-a')).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('Removed')
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByTestId('item-a')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(UNDO_HOLD_MS + 2000) })
    expect(write).not.toHaveBeenCalled()
  })

  it('AC-10 writes once when the eight-second undo window ends', () => {
    const write = vi.fn()
    render(<List items={['a']} write={write} />)
    removeThroughMenu('a')
    act(() => { vi.advanceTimersByTime(7999) })
    expect(write).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1) })
    expect(write).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('AC-10 writes at once when the page changes or Settings closes', () => {
    const write = vi.fn()
    const view = render(<List items={['a']} write={write} />)
    removeThroughMenu('a')
    view.unmount()
    expect(write).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(UNDO_HOLD_MS + 2000) })
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('AC-10 writes the pending removal before the next one starts', () => {
    const write = vi.fn()
    const view = render(<List items={['a', 'b']} write={write} />)
    removeThroughMenu('a')
    removeThroughMenu('b')
    expect(write.mock.calls).toEqual([['a']])
    view.unmount()
    expect(write.mock.calls).toEqual([['a'], ['b']])
  })
})
