import type { Branded } from '@anotherharness/ah-brand'

/** Stable identity shared by every event of one fallback episode. */
export type FallbackId = Branded<'FallbackId'>

/**
 * Brand an implementation-minted fallback episode identity.
 * @param id - opaque episode identity.
 * @returns the same string, branded; no validation is performed.
 */
export function FallbackId(id: string): FallbackId {
  return id as FallbackId
}
