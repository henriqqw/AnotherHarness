/**
 * The card and the row every Settings page uses. Both carry an optional
 * search anchor (`data-settings-row`), so a Settings search result or a deep
 * link can scroll to them, and at most one badge: a single `badge` seat
 * rather than a list, so a crowded card cannot happen.
 */

import type { ReactNode } from 'react'
import clsx from 'clsx'
import { ResetButton } from './ResetButton.tsx'
import css from './SettingsCard.module.css'

/** Props of {@link SettingsCard}. */
export interface SettingsCardProps {
  /** Search anchor the card renders as `data-settings-row`. */
  anchor?: string | undefined
  /** Leading glyph, such as a provider mark. */
  icon?: ReactNode
  /** Localized title; a long one wraps rather than truncating. */
  title?: string | undefined
  /** Localized one-line description under the title. */
  description?: string | undefined
  /** The card's one badge, such as a `Tag`. */
  badge?: ReactNode
  /** Controls at the top right, such as a switch or an `OverflowMenu`. */
  actions?: ReactNode
  /** The card body. */
  children?: ReactNode
  /** Extra class for a page-specific state, such as a selected card. */
  className?: string | undefined
}

/**
 * Render one Settings card as a btop-style panel (specs/client/0005 AC-13):
 * the title and badge sit in the top border, the icon, description and
 * actions in the header row below it.
 * @param props - the card's anchor, header parts, and body.
 * @returns the card.
 */
export function SettingsCard({ anchor, icon, title, description, badge, actions, children, className }: SettingsCardProps) {
  const legend = title !== undefined || badge != null
  const hasDescription = description !== undefined && description !== ''
  const header = icon != null || hasDescription || actions != null
  return (
    <div className={clsx(css.card, legend && css.titled, className)} data-settings-row={anchor}>
      {legend && (
        <div className={css.legend} data-panel-title="">
          {title !== undefined && <span className={css.title}>{title}</span>}
          {badge != null && <span className={css.badge}>{badge}</span>}
        </div>
      )}
      {header && (
        <div className={css.header}>
          {icon != null && <span className={css.icon}>{icon}</span>}
          <div className={css.text}>
            {hasDescription && <p className={css.description}>{description}</p>}
          </div>
          {actions != null && <div className={css.actions}>{actions}</div>}
        </div>
      )}
      {children != null && <div className={css.body}>{children}</div>}
    </div>
  )
}

/** Props of {@link SettingsRow}. */
export interface SettingsRowProps {
  /** Search anchor the row renders as `data-settings-row`. */
  anchor?: string | undefined
  /** Localized row label. */
  label: string
  /** Localized one-line description under the label. */
  description?: string | undefined
  /** The row's one badge. */
  badge?: ReactNode
  /** The row's control, at the right. */
  control?: ReactNode
  /** Offer Reset beside the control while the value differs from its default. */
  reset?: { label: string; ariaLabel?: string | undefined; onReset: () => void } | undefined
}

/**
 * Render one Settings row: label and description on the left, the control on
 * the right, and Reset beside it while the value is not the default.
 * @param props - the row's anchor, copy, badge, control, and reset.
 * @returns the row.
 */
export function SettingsRow({ anchor, label, description, badge, control, reset }: SettingsRowProps) {
  return (
    <div className={css.row} data-settings-row={anchor}>
      <div className={css.text}>
        <div className={css.titleLine}>
          <span className={css.label}>{label}</span>
          {badge != null && <span className={css.badge}>{badge}</span>}
        </div>
        {description !== undefined && description !== '' && <p className={css.description}>{description}</p>}
      </div>
      <div className={css.actions}>
        {reset !== undefined && <ResetButton {...reset} />}
        {control}
      </div>
    </div>
  )
}
