/**
 * The Reset control of a Settings row. A row shows it only while its value
 * differs from the default; choosing it writes the default back. The owner
 * localizes both the visible label and the accessible name, which names the
 * row so several Reset buttons on one page stay distinct.
 */

import { Button } from '../Button.tsx'

/** Props of {@link ResetButton}. */
export interface ResetButtonProps {
  /** Localized visible label, such as "Reset". */
  label: string
  /** Localized accessible name naming the row, such as "Reset Appearance". */
  ariaLabel?: string | undefined
  /** Write the row's default value. */
  onReset: () => void
}

/**
 * Render a row's Reset button.
 * @param props - the localized label and accessible name, and the reset write.
 * @returns the small Reset button, marked `data-settings-reset`.
 */
export function ResetButton({ label, ariaLabel, onReset }: ResetButtonProps) {
  return (
    <Button size="sm" aria-label={ariaLabel} data-settings-reset="" onClick={onReset}>
      {label}
    </Button>
  )
}
