/**
 * Deferred destructive writes. A removal hides its item at once and holds
 * the write until the undo window ends; Undo cancels the write, so nothing
 * is ever written back. The write runs exactly once: when the undo toast
 * ends, when another removal starts, or when the page unmounts (the user left
 * the page or closed Settings), so a hidden item is never left half-removed.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Toast } from '../Toast.tsx'

/** Full-opacity hold of the undo toast; with the toast's one-second fade the undo window is eight seconds. */
export const UNDO_HOLD_MS = 7000

/** The pending removal of one page and its controls. */
export interface DeferredRemoval {
  /** Id of the item hidden while its write waits, or undefined. */
  pending: string | undefined
  /**
   * Hide an item and hold its write; a removal already pending writes first.
   * @param id - the item to hide.
   * @param write - the destructive write, run once when the window ends.
   */
  remove: (id: string, write: () => void) => void
  /** Cancel the pending removal: the item returns and nothing is written. */
  undo: () => void
  /** Write the pending removal now. */
  commit: () => void
}

/**
 * Hold destructive writes behind an undo window.
 * @returns the pending removal and its controls.
 */
export function useDeferredRemoval(): DeferredRemoval {
  const held = useRef<{ id: string; write: () => void } | undefined>(undefined)
  const [pending, setPending] = useState<string | undefined>(undefined)
  const commit = useCallback((): void => {
    const current = held.current
    held.current = undefined
    setPending(undefined)
    current?.write()
  }, [])
  const remove = useCallback((id: string, write: () => void): void => {
    const previous = held.current
    held.current = { id, write }
    setPending(id)
    previous?.write()
  }, [])
  const undo = useCallback((): void => {
    held.current = undefined
    setPending(undefined)
  }, [])
  useEffect(() => () => {
    const current = held.current
    held.current = undefined
    current?.write()
  }, [])
  return { pending, remove, undo, commit }
}

/**
 * Render the undo toast of a pending removal: the existing `Toast` with an
 * Undo action, held for the undo window.
 * @param props.removal - the page's {@link useDeferredRemoval} state.
 * @param props.text - localized sentence naming what was removed.
 * @param props.undoLabel - localized Undo label.
 * @returns the toast while a removal is pending, else null.
 */
export function UndoToast({ removal, text, undoLabel }: { removal: DeferredRemoval; text: string; undoLabel: string }) {
  if (removal.pending === undefined) return null
  return (
    <Toast
      key={removal.pending}
      text={text}
      holdMs={UNDO_HOLD_MS}
      actions={[{ label: undoLabel, onClick: removal.undo }]}
      onDone={removal.commit}
    />
  )
}
