/**
 * The sticky Discard and Save footer of a multi-field or credential form. It
 * shows only while the form differs from the stored values, and it reports
 * that state to its owner, so the Settings shell can mark the page and ask
 * before leaving it. Save writes the form once; Discard restores the stored
 * values. The form owns both writes; the footer owns no copy.
 */

import { useEffect, useRef } from 'react'
import { Button } from '../Button.tsx'
import css from './UnsavedChangesFooter.module.css'

/** Props of {@link UnsavedChangesFooter}. */
export interface UnsavedChangesFooterProps {
  /** Whether the form differs from the stored values; the footer renders only while true. */
  unsaved: boolean
  /** Localized sentence naming the unsaved state. */
  message: string
  /** Localized Discard label. */
  discardLabel: string
  /** Localized Save label. */
  saveLabel: string
  /** Whether a save is in flight: both actions wait for it. */
  saving?: boolean | undefined
  /** Whether the form cannot be saved yet, such as an invalid field. */
  saveDisabled?: boolean | undefined
  /** Restore the stored values. */
  onDiscard: () => void
  /** Write the form once. */
  onSave: () => void
  /**
   * Receives every change of `unsaved`, and false when the footer unmounts;
   * pass the Settings page's `setUnsaved`.
   */
  onUnsavedChange?: ((unsaved: boolean) => void) | undefined
}

/**
 * Render the sticky footer while the form has unsaved changes.
 * @param props - the unsaved state, the copy, and the two actions.
 * @returns the footer, or null while the form matches the stored values.
 */
export function UnsavedChangesFooter({
  unsaved, message, discardLabel, saveLabel, saving = false, saveDisabled = false, onDiscard, onSave, onUnsavedChange,
}: UnsavedChangesFooterProps) {
  const report = useRef(onUnsavedChange)
  report.current = onUnsavedChange
  useEffect(() => { report.current?.(unsaved) }, [unsaved])
  useEffect(() => () => { report.current?.(false) }, [])
  if (!unsaved) return null
  return (
    <div className={css.footer} role="region" aria-label={message} data-unsaved-changes-footer="">
      <p className={css.message}>{message}</p>
      <div className={css.actions}>
        <Button variant="outline" disabled={saving} onClick={onDiscard}>{discardLabel}</Button>
        <Button variant="primary" disabled={saving || saveDisabled} onClick={onSave}>{saveLabel}</Button>
      </div>
    </div>
  )
}
