/** The General section: one column rendering feature-owned item contributions. */
import type { HostObservable, InjectFace, PropsRenderSlots, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import css from './GeneralSection.module.css'

/** The General entry's injected face: the row ids in ledger order. */
export interface GeneralSectionInjected {
  hooks: { items: HostObservable<readonly string[]> }
}

/** Full component props: section owner share plus item render share. */
export type GeneralSectionComponentProps =
  PropsRuntime<'settings.section'> & PropsRenderSlots<'settings.general.item'> & InjectFace<GeneralSectionInjected>

/**
 * Render the General section content column. Each row renders inside its own
 * box-less anchor, `data-settings-row="<row id>"`, so a search result can
 * reach it, and receives the shell's `saved` confirmation.
 * @param props - composed slot props (contract/slots.ts).
 * @returns the section element tree.
 */
export function GeneralSection({ renderSlot, saved, useItems }: GeneralSectionComponentProps) {
  const items = useItems(ids => ids)
  return (
    <div className={css.section}>
      {items.map(id => (
        <div key={id} className={css.item} data-settings-row={id}>
          {renderSlot('settings.general.item', saved === undefined ? {} : { saved }, { only: id })}
        </div>
      ))}
    </div>
  )
}
