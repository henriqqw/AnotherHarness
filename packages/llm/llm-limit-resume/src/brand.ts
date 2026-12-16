import type { Branded } from '@squidharness/squid-brand'

/** Stable identity of one resume scheduled after a provider limit. */
export type LimitResumeId = Branded<'LimitResumeId'>

/**
 * Brand an implementation-minted resume identity.
 * @param id - opaque resume identity.
 * @returns the same string, branded; no validation is performed.
 */
export function LimitResumeId(id: string): LimitResumeId {
  return id as LimitResumeId
}
