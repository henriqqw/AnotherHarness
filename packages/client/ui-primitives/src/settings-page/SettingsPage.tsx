/**
 * The Settings page shell and its sections. A page is one column inside the
 * Settings content area: a sticky header with the title, one description
 * line, and the page's primary action at the top right, then its sections.
 * The page never scrolls itself; the Settings content area is the single
 * scroll area, and the header sticks to its top.
 */

import { useId, type ReactNode } from 'react'
import css from './SettingsPage.module.css'

/** Props of {@link SettingsPage}. */
export interface SettingsPageProps {
  /** Localized page title. */
  title: string
  /** Localized one-line description under the title. */
  description?: string | undefined
  /** The page's primary action, shown at the top right of the header. */
  action?: ReactNode
  /** The page's sections and cards. */
  children?: ReactNode
  /** Sticky content after the sections, such as an `UnsavedChangesFooter`. */
  footer?: ReactNode
}

/**
 * Render one Settings page.
 * @param props - the page's title, description, action, sections, and footer.
 * @returns the page, labelled by its title.
 */
export function SettingsPage({ title, description, action, children, footer }: SettingsPageProps) {
  const titleId = useId()
  return (
    <section className={css.page} aria-labelledby={titleId} data-settings-page="">
      <header className={css.header}>
        <div className={css.heading}>
          <h2 id={titleId} className={css.title}>{title}</h2>
          {description !== undefined && description !== '' && <p className={css.description}>{description}</p>}
        </div>
        {action != null && <div className={css.action}>{action}</div>}
      </header>
      <div className={css.body}>{children}</div>
      {footer}
    </section>
  )
}

/** Props of {@link SettingsSection}. */
export interface SettingsSectionProps {
  /** Localized section header. */
  title: string
  /** Localized one-line description under the header. */
  description?: string | undefined
  /** An action beside the header, such as an Add button. */
  action?: ReactNode
  /** The section's cards and rows. */
  children?: ReactNode
}

/**
 * Render one section of a Settings page under its header.
 * @param props - the header, its description and action, and the section content.
 * @returns the section, labelled by its header.
 */
export function SettingsSection({ title, description, action, children }: SettingsSectionProps) {
  const titleId = useId()
  return (
    <section className={css.section} aria-labelledby={titleId}>
      <div className={css.sectionHeader}>
        <div className={css.heading}>
          <h3 id={titleId} className={css.sectionTitle}>{title}</h3>
          {description !== undefined && description !== '' && <p className={css.description}>{description}</p>}
        </div>
        {action != null && <div className={css.action}>{action}</div>}
      </div>
      <div className={css.sectionBody}>{children}</div>
    </section>
  )
}
