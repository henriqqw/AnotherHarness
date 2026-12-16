/**
 * Refuse `cordis.yml` rows that still name a pre-SQUID package.
 *
 * Packages were published under `@anotherharness` before the product became
 * SQUID. A row that still names one would otherwise fail as an unresolvable
 * import that does not say what to write instead
 * ([spec 0007](../../../../specs/client/0007-rename-to-squid.md)).
 */
import type { EntryOptions } from '@squidharness/cordis-plugin-loader'

const LEGACY_SCOPE = '@anotherharness/'

/**
 * Map a pre-SQUID package name to its SQUID name.
 * @param name - plugin row name or import specifier.
 * @returns the SQUID package name, or `undefined` when `name` does not use the old scope.
 */
export function legacyPluginReplacement(name: string): string | undefined {
  if (!name.startsWith(LEGACY_SCOPE)) return undefined
  const rest = name.slice(LEGACY_SCOPE.length)
  if (rest === 'ah' || rest.startsWith('ah/')) return `@squidharness/squid${rest.slice(2)}`
  if (rest.startsWith('ah-')) return `@squidharness/squid-${rest.slice(3)}`
  return `@squidharness/${rest}`
}

/**
 * Throw when any row names a pre-SQUID package.
 * @param entries - composed entry list about to be passed to the Loader.
 * @param binName - diagnostic prefix.
 * @throws Error naming every old package and its replacement.
 */
export function assertNoLegacyPluginNames(entries: readonly EntryOptions[], binName = 'squid'): void {
  const found = new Map<string, string>()
  for (const row of entries) {
    const replacement = legacyPluginReplacement(row.name)
    if (replacement !== undefined) found.set(row.name, replacement)
  }
  if (found.size === 0) return
  const pairs = [...found].map(([legacy, current]) => `${legacy} -> ${current}`).join(', ')
  throw new Error(`${binName}: cordis.yml names packages from before the SQUID rename; replace ${pairs}`)
}
