/** The fallback chain as the Models page edits it: catalog checks and ordered writes. */
import type { ModelCatalog } from '@squidharness/squid-api-session-controller/types'
import type { FallbackRoute } from '@squidharness/squid-llm-fallback/types'
import { FieldPreference } from './field-preference.ts'

/** The `llm-fallback` fields the browser reads and writes. */
export interface FallbackConfig {
  chain: readonly FallbackRoute[]
}

/** Why a chain entry would never serve: the catalog lacks its provider, its model, or its effort. */
export type ChainEntryIssue = 'provider' | 'model' | 'effort'

/**
 * Check one entry against the loaded catalog. A provider whose own listing
 * failed is not flagged: its models are unknown, not absent.
 * @param entry - one chain entry.
 * @param catalog - the Host's available-model catalog.
 * @returns the first problem found, or undefined when the entry can serve.
 */
export function chainEntryIssue(entry: FallbackRoute, catalog: ModelCatalog): ChainEntryIssue | undefined {
  const group = catalog.groups.find(candidate => candidate.id === entry.provider)
  if (group === undefined) {
    return catalog.failures.some(failure => failure.id === entry.provider) ? undefined : 'provider'
  }
  const model = group.models.find(candidate => candidate.id === entry.model)
  if (model === undefined) return 'model'
  if (entry.reasoningEffort === undefined) return undefined
  return model.reasoning?.efforts.some(effort => effort.id === entry.reasoningEffort) === true ? undefined : 'effort'
}

/** Writes the whole chain without publishing an optimistic value. */
export class ChainPreference extends FieldPreference<FallbackConfig> {
  /**
   * Persist the chain; a refusal or a transport failure leaves the accepted chain visible.
   * @param chain - the complete next chain, in order.
   * @returns completion after the write settles.
   */
  setChain(chain: readonly FallbackRoute[]): Promise<void> {
    return this.write('chain', chain)
  }
}
