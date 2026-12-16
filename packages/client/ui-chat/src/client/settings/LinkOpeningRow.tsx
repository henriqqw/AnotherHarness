/** General Settings row for Chat HTTP(S) link destinations. */
import type { ObservableSnapshot } from '@squidharness/squid-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import { DEFAULT_LINK_OPENING, type LinkOpening } from '../../chat-settings.ts'
import { chatReset, PreferenceRow } from './PreferenceRow.tsx'

/** Registration-side link-opening preference. */
export interface LinkOpeningRowInjected {
  hooks: {
    /** Current destination, bound as useLinkOpening. */
    linkOpening: ObservableSnapshot<LinkOpening>
    /** Whether the built-in browser is registered, bound as useBrowserAvailable. */
    browserAvailable: ObservableSnapshot<boolean>
  }
  /** Change the default destination for Chat HTTP(S) links. */
  setLinkOpening: (destination: LinkOpening) => void
}

/** Full Settings-row props. */
export type LinkOpeningRowProps =
  PropsRuntime<'settings.general.item'>
  & PropsLocale<'chat'>
  & InjectFace<LinkOpeningRowInjected>

/**
 * Render the link-opening destination selector. A change or Reset writes at
 * once and confirms with the shell's Saved toast.
 * @param props - Composed Settings slot props.
 * @returns The preference row.
 */
export function LinkOpeningRow({ useLinkOpening, useBrowserAvailable, setLinkOpening, saved, t }: LinkOpeningRowProps) {
  const destination = useLinkOpening(value => value)
  const browserAvailable = useBrowserAvailable(value => value)
  if (!browserAvailable) return null
  const title = t('settings.links.title')
  return (
    <PreferenceRow
      title={title}
      description={t('settings.links.description')}
      value={destination}
      selectedLabel={t(destination === 'sidebar' ? 'settings.links.sidebar' : 'settings.links.newTab')}
      options={[
        { id: 'sidebar', label: t('settings.links.sidebar') },
        { id: 'new-tab', label: t('settings.links.newTab') },
      ]}
      reset={chatReset(t, title, DEFAULT_LINK_OPENING)}
      onSelect={(value) => {
        setLinkOpening(value as LinkOpening)
        saved?.()
      }}
    />
  )
}
