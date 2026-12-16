/**
 * The ⋯ menu of a Settings card or row, on `Menu`. An item may require a
 * confirm step: choosing it opens a confirm dialog, and only Confirm selects
 * it. Remove and Delete use that step, then hide the item behind an undo
 * toast through {@link useDeferredRemoval}. The menu owns no copy.
 */

import { useState, type ReactNode } from 'react'
import { Button } from '../Button.tsx'
import { IconEllipsisOutlineRegular } from '../icons/index.tsx'
import { Menu } from '../Menu.tsx'
import { Modal } from '../Modal.tsx'
import css from './OverflowMenu.module.css'

/** The confirm step one item requires; all copy is localized by the owner. */
export interface OverflowMenuConfirm {
  /** Dialog title, such as "Remove OpenAI?". */
  title: string
  /** What confirming does and whether it can be undone. */
  description?: string | undefined
  /** The confirming action's label. */
  confirmLabel: string
  /** The cancelling action's label. */
  cancelLabel: string
  /** The dialog close button's accessible name. */
  closeLabel: string
}

/** One ⋯ menu item. */
export interface OverflowMenuItem {
  /** Id passed to `onSelect`. */
  id: string
  /** Localized label. */
  label: string
  /** Leading glyph. */
  icon?: ReactNode
  /** Destructive styling, for Remove and Delete. */
  danger?: boolean
  /** Whether the item cannot be chosen. */
  disabled?: boolean
  /** Ask before selecting the item. */
  confirm?: OverflowMenuConfirm | undefined
}

/** Props of {@link OverflowMenu}. */
export interface OverflowMenuProps {
  /** The ⋯ trigger's accessible name, such as "More actions for OpenAI". */
  label: string
  /** The menu items. */
  items: readonly OverflowMenuItem[]
  /** Called with the chosen item's id; after Confirm for an item with a confirm step. */
  onSelect: (id: string) => void
  /** Whether the trigger is unavailable. */
  disabled?: boolean | undefined
}

/**
 * Render the ⋯ trigger, its menu, and the confirm dialog of an item that asks first.
 * @param props - the trigger's name, the items, and the selection callback.
 * @returns the trigger with its menu and dialog.
 */
export function OverflowMenu({ label, items, onSelect, disabled = false }: OverflowMenuProps) {
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState<OverflowMenuItem | undefined>(undefined)
  const choose = (id: string): void => {
    setOpen(false)
    const item = items.find(candidate => candidate.id === id)
    if (item?.confirm !== undefined) setConfirming(item)
    else onSelect(id)
  }
  const confirm = confirming?.confirm
  return (
    <>
      <Menu
        open={open}
        onClose={() => { setOpen(false) }}
        items={items.map(item => ({
          id: item.id,
          label: item.label,
          ...item.icon === undefined ? {} : { icon: item.icon },
          ...item.danger === undefined ? {} : { danger: item.danger },
          ...item.disabled === undefined ? {} : { disabled: item.disabled },
        }))}
        onSelect={choose}
        align="end"
        portal
        anchor={(
          <Button
            size="sm"
            className={css.trigger}
            aria-label={label}
            aria-haspopup="menu"
            aria-expanded={open}
            disabled={disabled}
            onClick={() => { setOpen(value => !value) }}
          >
            <IconEllipsisOutlineRegular size={16} />
          </Button>
        )}
      />
      {confirming !== undefined && confirm !== undefined && (
        <Modal
          open
          title={confirm.title}
          closeLabel={confirm.closeLabel}
          {...confirm.description === undefined ? {} : { description: confirm.description }}
          onClose={() => { setConfirming(undefined) }}
          footer={(
            <>
              <Button variant="outline" data-modal-autofocus="" onClick={() => { setConfirming(undefined) }}>
                {confirm.cancelLabel}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setConfirming(undefined)
                  onSelect(confirming.id)
                }}
              >
                {confirm.confirmLabel}
              </Button>
            </>
          )}
        />
      )}
    </>
  )
}
