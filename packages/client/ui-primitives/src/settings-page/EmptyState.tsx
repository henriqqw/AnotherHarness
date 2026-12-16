/** The empty state every Settings page shows where a list has nothing in it yet, and where a search finds nothing. */

import type { ReactNode } from 'react'
import css from './EmptyState.module.css'

/** Props of {@link EmptyState}. */
export interface EmptyStateProps {
  /** Leading glyph. */
  icon?: ReactNode
  /** Localized headline. */
  title: string
  /** Localized sentence under the headline. */
  description?: string | undefined
  /** The action that fills the list, such as an Add button. */
  action?: ReactNode
}

/**
 * Render an empty state.
 * @param props - its glyph, copy, and action.
 * @returns the centered empty state.
 */
export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className={css.empty} data-empty-state="">
      {icon != null && <span className={css.icon} aria-hidden>{icon}</span>}
      <p className={css.title}>{title}</p>
      {description !== undefined && description !== '' && <p className={css.description}>{description}</p>}
      {action != null && <div className={css.action}>{action}</div>}
    </div>
  )
}
