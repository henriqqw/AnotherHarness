/**
 * The General page: feature-owned preference rows grouped into the sections
 * Appearance, Sessions, Language, Shortcuts, and About & advanced, in that
 * order. A row names its section when it registers; a row without one renders
 * at the end of Sessions. A section with no rows is left out.
 */
import { SettingsCard, SettingsPage, SettingsSection } from '@squidharness/squid-client-ui-primitives'
import type { SettingsGeneralSection } from '@squidharness/squid-client-ui-settings/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { SettingsKey } from './locales.ts'
import css from './GeneralSection.module.css'

/** One General row: its registration id and the section it renders in. */
export interface GeneralRow {
  /** Row id, also the row's search anchor. */
  id: string
  /** Registered section; undefined renders at the end of Sessions. */
  section: SettingsGeneralSection | undefined
}

/** The General entry's injected face: the rows in ledger order. */
export interface GeneralSectionInjected {
  hooks: { items: HostObservable<readonly GeneralRow[]> }
}

/** Full component props: section owner share, item render share, and the settings dictionary. */
export type GeneralSectionComponentProps =
  PropsRuntime<'settings.section'> & PropsRenderSlots<'settings.general.item'> & PropsLocale<'settings'>
  & InjectFace<GeneralSectionInjected>

/** The page's sections, in display order, with their header keys. */
const SECTIONS: readonly { id: SettingsGeneralSection; title: SettingsKey }[] = [
  { id: 'appearance', title: 'general.section.appearance' },
  { id: 'sessions', title: 'general.section.sessions' },
  { id: 'language', title: 'general.section.language' },
  { id: 'shortcuts', title: 'general.section.shortcuts' },
  { id: 'about', title: 'general.section.about' },
]

const KNOWN: ReadonlySet<string> = new Set(SECTIONS.map(section => section.id))

/**
 * Order the rows of one section: rows that name it in ledger order, and for
 * Sessions the rows that name no known section after them.
 * @param rows - every General row, in ledger order.
 * @param section - the section to fill.
 * @returns the section's row ids.
 */
function rowsOf(rows: readonly GeneralRow[], section: SettingsGeneralSection): string[] {
  const named = rows.filter(row => row.section === section).map(row => row.id)
  if (section !== 'sessions') return named
  return [...named, ...rows.filter(row => row.section === undefined || !KNOWN.has(row.section)).map(row => row.id)]
}

/**
 * Render the General page. Each row renders inside its own box-less anchor,
 * `data-settings-row="<row id>"`, so a search result can reach it, and
 * receives the shell's `saved` confirmation.
 * @param props - composed slot props (contract/slots.ts).
 * @returns the page element tree.
 */
export function GeneralSection({ renderSlot, saved, t, useItems }: GeneralSectionComponentProps) {
  const rows = useItems(items => items)
  const owner = saved === undefined ? {} : { saved }
  return (
    <SettingsPage title={t('general.nav')} description={t('general.description')}>
      {SECTIONS.map(({ id, title }) => {
        const ids = rowsOf(rows, id)
        if (ids.length === 0) return null
        return (
          <SettingsSection key={id} title={t(title)}>
            <SettingsCard className={css.rows}>
              <div className={css.section} data-general-section={id}>
                {ids.map(row => (
                  <div key={row} className={css.item} data-settings-row={row}>
                    {renderSlot('settings.general.item', owner, { only: row })}
                  </div>
                ))}
              </div>
            </SettingsCard>
          </SettingsSection>
        )
      })}
    </SettingsPage>
  )
}
