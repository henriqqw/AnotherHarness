/**
 * Models-page extension slots — the seats through which a plugin
 * distributed outside this repository adds UI to the Models settings section
 * without editing it.
 *
 * `settings.models.provider-card` is keyed by the row's owning settings
 * namespace (`ProviderDirectoryEntry.settingsNs`): an adapter family's
 * companion plugin registers one entry under the family's namespace and
 * receives every card of that family — shipped, added, and hand-declared rows
 * alike — while the section never learns what the namespace means. Keying on
 * the namespace follows `settings.plugin.item`, and the key domain stays the
 * open string space because hand-declared route ids are user-chosen at
 * runtime.
 *
 * TYPE HOME RATIONALE: the Models section declares these slots at runtime,
 * and a plugin registering an extension already depends on this package for
 * the declaration. The types therefore live with their declarer.
 */

import type {} from '@squidharness/squid-client-ui-slots'
import type { ProviderHealthDot } from './health-store.ts'
import type { ProviderDirectoryEntry } from './store.ts'

declare module '@squidharness/squid-client-ui-slots' {
  interface SlotMap {
    /**
     * One provider card's adapter extension area, dispatched with
     * `entryKey = settingsNs` on every card that renders a directory row: a
     * saved row's card (its first-run setup posture included) and the
     * add-provider draft card. The hand-declared draft card has no directory
     * row yet, so it dispatches nothing until saved. Without a registrant the
     * area renders nothing.
     */
    'settings.models.provider-card': { kind: 'keyed'; scope: 'root'; owner: ProviderCardExtrasOwnerProps }
    /** Optional account login choice before the credential editor. */
    'settings.models.sign-in': { kind: 'single'; scope: 'root'; owner: { complete: () => void; useApiKey: () => void } }
    /**
     * Ordered extension area above the providers, such as the Combos section.
     * It takes the footer's owner props. Without a registrant the area
     * renders nothing.
     */
    'settings.models.top': { kind: 'list'; scope: 'root'; owner: ModelsFooterOwnerProps }
    /**
     * Ordered extension area after the providers, such as the "Fallback for
     * other models" card. Without a registrant the area renders nothing.
     */
    'settings.models.footer': { kind: 'list'; scope: 'root'; owner: ModelsFooterOwnerProps }
  }
}

/** Owner share of one provider-card extension occurrence. */
export interface ProviderCardExtrasOwnerProps {
  /** The card's directory row (route id, display name, settings address, live state). */
  provider: ProviderDirectoryEntry
  /** Whether any layer configures this provider (its profile resolves); `false` while the add-provider draft edits a dormant row. */
  configured: boolean
  /** Whether the row's referenced api-key credential is confirmed configured (the page's credential join). */
  keyConfigured: boolean
}

/** Owner share of the Models areas above and below the providers. */
export interface ModelsFooterOwnerProps {
  /**
   * The dot each provider route shows, for every route the user checked this
   * session; a route absent here has not been checked.
   */
  health: Readonly<Record<string, ProviderHealthDot>>
  /** Show the Settings "Saved" confirmation after an instant write; absent outside Settings. */
  saved?: (() => void) | undefined
  /**
   * Report whether an area holds unsaved edits, so Settings marks the page and
   * asks before leaving it; absent outside Settings.
   * @param unsaved - whether the area's form differs from the stored values.
   */
  setUnsaved?: ((unsaved: boolean) => void) | undefined
}
