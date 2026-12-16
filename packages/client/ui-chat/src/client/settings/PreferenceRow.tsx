/** Localized two-column selector shared by Chat preference rows. */
import { useRef, useState } from 'react'
import { IconChevronDownOutlineRegular, Menu, ResetButton } from '@squidharness/squid-client-ui-primitives'
import type { PropsLocale } from '@squidharness/squid-client-ui-slots'
import css from './PreferenceRow.module.css'

/** Localized Reset copy of a row whose value can differ from its default. */
export interface PreferenceRowReset {
  /** Visible label, such as "Reset". */
  label: string
  /** Accessible name naming the row, such as "Reset Work details". */
  ariaLabel: string
  /** The value the row restores. */
  defaultValue: string
}

/**
 * Build a Chat row's Reset copy.
 * @param t - the Chat dictionary.
 * @param title - the row's localized title, named by the accessible name.
 * @param defaultValue - the value Reset restores.
 * @returns the Reset copy and default.
 */
export function chatReset(t: PropsLocale<'chat'>['t'], title: string, defaultValue: string): PreferenceRowReset {
  return { label: t('settings.reset'), ariaLabel: t('settings.resetRow', { title }), defaultValue }
}

/**
 * Render a preference label and its menu; selection restores focus before
 * publishing the new value. Choosing the current value writes nothing. While
 * the value differs from `reset.defaultValue`, Reset publishes the default.
 * @param props - localized copy, selected value, choices, Reset copy, and mutation callback.
 * @returns the settings row.
 */
export function PreferenceRow({ title, description, value, selectedLabel, options, reset, onSelect }: {
  title: string
  description: string
  value: string
  selectedLabel: string
  options: readonly { id: string; label: string }[]
  reset?: PreferenceRowReset | undefined
  /** Receives a value different from the current one. */
  onSelect: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const selectorRef = useRef<HTMLButtonElement>(null)
  const closeMenu = () => { setOpen(false) }
  const selectMode = (id: string) => {
    selectorRef.current?.focus({ preventScroll: true })
    closeMenu()
    if (id !== value) onSelect(id)
  }
  const selector = (
    <button
      ref={selectorRef}
      type="button"
      className={css.selector}
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={() => { setOpen(value => !value) }}
    >
      {selectedLabel}
      <IconChevronDownOutlineRegular className={css.chevron} />
    </button>
  )

  return (
    <div className={css.row}>
      <div className={css.rowText}>
        <div className={css.title}>{title}</div>
        <div className={css.desc}>{description}</div>
      </div>
      {reset !== undefined && reset.defaultValue !== value && (
        <ResetButton label={reset.label} ariaLabel={reset.ariaLabel} onReset={() => { onSelect(reset.defaultValue) }} />
      )}
      <Menu
        open={open}
        onClose={closeMenu}
        items={options}
        selectedId={value}
        onSelect={selectMode}
        align="end"
        portal
        anchor={selector}
      />
    </div>
  )
}
