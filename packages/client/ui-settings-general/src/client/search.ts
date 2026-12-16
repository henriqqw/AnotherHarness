/**
 * Settings search: rows travel with their registrations, so the index is
 * built in the browser from the section and General-row ledgers and crosses
 * no locale boundary. Matching is a case- and accent-insensitive substring
 * match over each row's label and keywords.
 */
import type { SettingsSearchRow, SettingsSearchRows } from '@squidharness/squid-client-ui-settings/client'

/** One searchable row, resolved to the page that shows it. */
export interface SettingsSearchEntry {
  /** Section id of the page. */
  section: string
  /** The page's localized label. */
  page: string
  /** Row anchor on the page; absent for the page itself. */
  anchor?: string | undefined
  /** Localized row label. */
  label: string
  /** Localized extra terms. */
  keywords: readonly string[]
}

/**
 * Fold text for matching: decomposed, combining marks removed, lower-cased.
 * @param text - label, keyword, or query.
 * @returns the folded text.
 */
export function foldSearchText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()
}

/**
 * Resolve a registration's search rows, reading a locale-following thunk.
 * @param rows - the registration's rows, a thunk, or nothing.
 * @returns the rows.
 */
export function resolveSearchRows(rows: SettingsSearchRows | undefined): readonly SettingsSearchRow[] {
  if (rows === undefined) return []
  return typeof rows === 'function' ? rows() : rows
}

/**
 * Find the rows a query names.
 * @param entries - the whole index.
 * @param query - the user's text.
 * @returns matching entries in index order; none for a blank query.
 */
export function searchSettings(entries: readonly SettingsSearchEntry[], query: string): SettingsSearchEntry[] {
  const needle = foldSearchText(query.trim())
  if (needle === '') return []
  return entries.filter(entry => [entry.label, ...entry.keywords].some(text => foldSearchText(text).includes(needle)))
}
