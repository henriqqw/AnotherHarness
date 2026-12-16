/**
 * Copy browser storage written under the pre-SQUID key prefix.
 *
 * Client stores persisted their state under `ah.*` keys before the product
 * became SQUID; they now read `squid.*` keys. The boot copies each old key
 * once so UI preferences survive the rename
 * ([spec 0007](../../../../specs/client/0007-rename-to-squid.md)).
 * @module @squidharness/squid-client-web/src/legacy-storage
 */

/** Key prefix client stores used before the SQUID rename. */
export const LEGACY_STORAGE_PREFIX = 'ah.'

/** Key prefix client stores use now. */
export const STORAGE_PREFIX = 'squid.'

/** `Storage` members the copy reads and writes. */
export type LegacyStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem'>

/**
 * Copy every `ah.<key>` entry to `squid.<key>` when the new key is absent.
 *
 * Old entries stay in place, and an existing new entry is never overwritten,
 * so running the copy again changes nothing.
 * @param storage - browser storage to migrate.
 * @returns the number of entries copied.
 */
export function copyLegacyStorageKeys(storage: LegacyStorage): number {
  const legacy: string[] = []
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index)
    if (key?.startsWith(LEGACY_STORAGE_PREFIX) === true) legacy.push(key)
  }
  let copied = 0
  for (const key of legacy) {
    const target = STORAGE_PREFIX + key.slice(LEGACY_STORAGE_PREFIX.length)
    const value = storage.getItem(key)
    if (value === null || storage.getItem(target) !== null) continue
    storage.setItem(target, value)
    copied++
  }
  return copied
}
