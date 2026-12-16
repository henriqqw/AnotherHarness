/**
 * Models-page extension slots — the two seats through which a plugin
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

import type {} from '@anotherharness/ah-client-ui-slots'
import type { StateDotState } from '@anotherharness/ah-client-ui-primitives'
import type { ProviderDirectoryEntry } from './store.ts'

declare module '@anotherharness/ah-client-ui-slots' {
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
     * Ordered extension area above the provider rows, such as the Combos
     * section. It receives the footer's owner props. Without a registrant the
     * area renders nothing.
     */
    'settings.models.top': { kind: 'list'; scope: 'root'; owner: ModelsFooterOwnerProps }
    /**
     * Ordered extension area after the provider rows and the add controls.
     * Without a registrant the area renders nothing.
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

/** The latest health check of one provider route, as the page shows it. */
export interface ProviderHealthView {
  /** Dot state: `done` for `ok`, `ongoing` while a check runs, `warning` for `rate-limited` and `unverifiable`, `error` otherwise. */
  readonly state: StateDotState
  /** Localized status line, such as "Connected · 214 ms · 63 models". */
  readonly label: string
}

/** Owner share of the top and footer areas. */
export interface ModelsFooterOwnerProps {
  /**
   * The latest health check of each provider route checked since the page
   * loaded, keyed by route id. A route never checked has no entry. Checks run
   * only on the user's Test or Check all, and nothing is persisted.
   */
  readonly health: ReadonlyMap<string, ProviderHealthView>
}
