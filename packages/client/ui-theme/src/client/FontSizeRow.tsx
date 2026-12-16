/**
 * Font-size preference row: title + role description + stepper pill (centered value; hover
 * reveals the up/down arrow column anchored to the pill's right edge) + a px
 * unit label after the pill. The text row is registered into the General
 * section item slot; the code and terminal rows render inside the font
 * settings group. The displayed value follows the persisted setting, never the
 * click echo.
 */
import {
  IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, ResetButton,
} from '@squidharness/squid-client-ui-primitives'
import type { PropsLocale, PropsRuntime, PropsStore } from '@squidharness/squid-client-ui-slots'
import { FONT_SIZE_SPECS, type FontRole } from '../theme-settings.ts'
import type {} from '@squidharness/squid-client-ui-settings/client'
import type { createFontRowStore } from './settings-store.ts'
import css from './FontSizeRow.module.css'

/** Injected business face: the row's font role and its write (t rides the standard locale seat). */
export interface FontSizeRowInjected {
  /** Font role this row edits. */
  role: FontRole
  /** Change this role's font size (integer px within its FONT_SIZE_SPECS range). */
  setFontSize: (px: number) => void
}

/** Full component props: runtime share + store share + locale seat + injected face. */
export type FontSizeRowComponentProps =
  PropsRuntime<'settings.general.item'> & PropsStore<ReturnType<typeof createFontRowStore>>
  & PropsLocale<'settings.theme'> & FontSizeRowInjected & {
    /** Disclosure button after the unit label; the font settings group passes it for the text row. */
    expander?: FontSizeRowExpander | undefined
  }

/** Controlled disclosure state for the button that expands more font settings. */
export interface FontSizeRowExpander {
  /** Whether the controlled region is shown. */
  open: boolean
  /** Id of the controlled region. */
  controls: string
  /** Toggle the region. */
  onToggle: () => void
}

/**
 * Render the font-size row. Each step writes once and confirms with the
 * shell's Saved toast; Reset shows while the size is not the role's default.
 * The text row previews conversation text at the persisted size.
 * @param props - composed slot props.
 * @returns the row element tree.
 */
export function FontSizeRow({ t, role, setFontSize, useStore, expander, saved }: FontSizeRowComponentProps) {
  const fontSize = useStore(s => s.fontSizes[role])
  const { min, max, default: initial } = FONT_SIZE_SPECS[role]
  const title = t(`fontSize.${role}.title`)
  const write = (px: number): void => {
    setFontSize(px)
    saved?.()
  }
  return (
    <div className={css.row}>
      <div className={css.rowText}>
        <div className={css.title}>{title}</div>
        <div className={css.desc}>{t(`fontSize.${role}.description`)}</div>
        {role === 'text' && (
          <div className={css.preview} style={{ fontSize }} data-font-size-preview="">{t('fontSize.preview')}</div>
        )}
      </div>
      <div className={css.control}>
        {fontSize !== initial && (
          <ResetButton label={t('reset')} ariaLabel={t('reset.label', { row: title })} onReset={() => { write(initial) }} />
        )}
        <div className={css.stepper}>
          <span className={css.value}>{fontSize}</span>
          <span className={css.arrows}>
            <button
              type="button"
              className={css.arrow}
              aria-label={t(`fontSize.${role}.increase`)}
              disabled={fontSize >= max}
              onClick={() => { write(fontSize + 1) }}
            >
              <IconChevronUpOutlineRegular size={9} />
            </button>
            <button
              type="button"
              className={css.arrow}
              aria-label={t(`fontSize.${role}.decrease`)}
              disabled={fontSize <= min}
              onClick={() => { write(fontSize - 1) }}
            >
              <IconChevronDownOutlineRegular size={9} />
            </button>
          </span>
        </div>
        <span className={css.unit}>{t('fontSize.unit')}</span>
        {expander !== undefined && (
          <button
            type="button"
            className={css.expander}
            aria-label={t('fontSize.more')}
            title={t('fontSize.more')}
            aria-expanded={expander.open}
            aria-controls={expander.controls}
            onClick={expander.onToggle}
          >
            <IconChevronDownOutlineRegular size={12} />
          </button>
        )}
      </div>
    </div>
  )
}
