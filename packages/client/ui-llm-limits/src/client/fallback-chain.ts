/** The fallback chain as the Models page edits it: catalog checks and ordered writes. */
import type { ModelCatalog } from '@squidharness/squid-api-session-controller/types'
import type { FallbackRoute } from '@squidharness/squid-llm-fallback/types'
import { FieldPreference } from './field-preference.ts'

/** One named combo as `llm-fallback` stores it (spec llm/0003). */
export interface ComboConfig {
  /** Combo id: `^[a-z0-9][a-z0-9-]{0,63}$`, unique. */
  id: string
  /** Display name; non-empty after trimming. */
  name: string
  /** Routes tried in order. */
  entries: readonly FallbackRoute[]
}

/** The `llm-fallback` fields the browser reads and writes. */
export interface FallbackConfig {
  chain: readonly FallbackRoute[]
  combos?: readonly ComboConfig[]
  defaultCooldownMs?: number
  maxCooldownMs?: number
  returnToPrimary?: boolean
  allowTextOnlyWithImages?: boolean
}

/** The `llm-fallback` fields the fallback card edits beside the chain. */
export type FallbackAdvancedField = 'defaultCooldownMs' | 'maxCooldownMs' | 'returnToPrimary' | 'allowTextOnlyWithImages'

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
  async setChain(chain: readonly FallbackRoute[]): Promise<void> {
    await this.write('chain', chain)
  }

  /**
   * Persist every combo; a refusal or a transport failure leaves the accepted combos visible.
   * @param combos - the complete next combo list, in order.
   * @returns whether the Host accepted the write.
   */
  setCombos(combos: readonly ComboConfig[]): Promise<boolean> {
    return this.write('combos', combos)
  }

  /**
   * Persist one advanced field of the fallback card.
   * @param field - the field.
   * @param value - its new value.
   * @returns whether the Host accepted the write.
   */
  setAdvanced(field: FallbackAdvancedField, value: number | boolean): Promise<boolean> {
    return this.write(field, value)
  }
}
