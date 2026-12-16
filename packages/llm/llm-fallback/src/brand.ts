import type { Branded } from '@squidharness/squid-brand'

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

/** User-chosen identity of one model combo, selected as model `<id>` of the `combo` route. */
export type ComboId = Branded<'ComboId'>

/**
 * Brand a combo identity read from the Config or a durable event.
 * @param id - combo identity.
 * @returns the same string, branded; no validation is performed.
 */
export function ComboId(id: string): ComboId {
  return id as ComboId
}
