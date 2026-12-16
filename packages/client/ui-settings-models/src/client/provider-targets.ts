/**
 * Provider identities shared by the Models cards, the add dialog, and the
 * destructive-action copy: the settings address an editor writes, the label
 * copy names a provider by, and the endpoint host a card shows.
 */

import { deriveKeyRef } from './store.ts'
import type { ProviderRow } from './store.ts'

/** Provider identity shared by row actions and confirmation copy. */
export interface ProviderIdentity {
  /** Stable provider route id. */
  provider: string
  /** Human-facing provider name. */
  displayName: string
}

/** One existing row or dormant directory entry addressed by an editor action. */
export interface EditorTarget extends ProviderIdentity {
  /** Settings namespace that stores the profile. */
  settingsNs: string
  /** Path from that namespace's section root to the profile. */
  settingsPath: readonly string[]
  /** Writable credential identified under this page's conventional reference. */
  credentialRef?: string
  /** The adapter reports this route as one it does not ship. */
  declared?: boolean
}

/**
 * The editor target of one joined row. The page-managed credential is named
 * only when the profile uses the page's conventional reference and that
 * credential is stored and writable, so removal never touches a key managed
 * elsewhere.
 * @param row - the joined provider row.
 * @returns the row's editor target.
 */
export function targetOf(row: ProviderRow): EditorTarget {
  const managedRef = deriveKeyRef(row.entry.provider)
  const credentialRef = row.apiKeyEnv === managedRef
    && row.credential?.configured === true
    && row.credential.writable
    ? managedRef
    : undefined
  return {
    provider: row.entry.provider,
    displayName: row.entry.displayName,
    settingsNs: row.entry.settingsNs,
    settingsPath: row.entry.settingsPath,
    ...credentialRef === undefined ? {} : { credentialRef },
    // Only declared routes may expose route-owned fields.
    ...row.entry.declared === true ? { declared: true } : {},
  }
}

/**
 * The provider-card seat's credential fact: the reference this page would use
 * for the row — the profile's `apiKeyEnv`, or the page's derived
 * `<ROUTE>_API_KEY` while the profile names none — confirmed configured.
 * @param row - the joined provider row.
 * @returns whether that reference is configured.
 */
export function keyConfiguredOf(row: ProviderRow): boolean {
  return row.apiKeyEnv !== undefined
    ? row.credential?.configured === true
    : row.derivedCredential?.configured === true
}

/**
 * Stable visible and accessible identity for one provider target.
 * @param target - the provider's route id and display name.
 * @returns the display name, with the route id when the two differ.
 */
export function providerTargetLabel(target: ProviderIdentity): string {
  return target.provider === target.displayName
    ? target.provider
    : `${target.displayName} (${target.provider})`
}

/**
 * Replace the one provider placeholder in localized destructive-action copy.
 * @param template - localized copy naming `{provider}`.
 * @param target - the provider the copy names.
 * @returns the filled copy.
 */
export function providerCopy(template: string, target: ProviderIdentity): string {
  return template.replace('{provider}', () => providerTargetLabel(target))
}

/**
 * The host a card shows for a base URL.
 * @param baseURL - the route's base URL, when known.
 * @returns the URL's host, or undefined when the URL is absent or unreadable.
 */
export function endpointHost(baseURL: string | undefined): string | undefined {
  if (baseURL === undefined || !URL.canParse(baseURL)) return undefined
  return new URL(baseURL).host
}
