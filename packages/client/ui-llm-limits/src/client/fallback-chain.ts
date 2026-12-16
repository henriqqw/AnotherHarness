/** The fallback chain as the Models page edits it: catalog checks and ordered writes. */
import type { ModelCatalog } from '@anotherharness/ah-api-session-controller/types'
import type { FallbackRoute } from '@anotherharness/ah-llm-fallback/types'
import { FieldPreference } from './field-preference.ts'

/** One named combo as the `llm-fallback` `combos` field stores it. */
export interface ComboConfig {
  /** Lowercase slug matching {@link COMBO_ID_PATTERN}; selected as `combo/<id>`. */
  id: string
  /** Display name; non-empty after trimming. */
  name: string
  /** Ordered entries; an empty list is a saved draft the picker does not offer. */
  entries: readonly FallbackRoute[]
}

/** The `llm-fallback` fields the browser reads and writes. */
export interface FallbackConfig {
  chain: readonly FallbackRoute[]
  combos?: readonly ComboConfig[]
  /** Cooldown in milliseconds when the provider names no delay. */
  defaultCooldownMs?: number
  /** Upper bound of any cooldown, in milliseconds. */
  maxCooldownMs?: number
  /** Whether a later turn returns to the primary once its cooldown ends. */
  returnToPrimary?: boolean
  /** Whether a text-only entry may serve a request that carries images. */
  allowTextOnlyWithImages?: boolean
}

/** Advanced `llm-fallback` fields the fallback card edits one at a time. */
export type FallbackOption = 'defaultCooldownMs' | 'maxCooldownMs' | 'returnToPrimary' | 'allowTextOnlyWithImages'

/** The id rule of a combo, as llm-fallback validates it. */
export const COMBO_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u

/** Why a combo id cannot be saved: it breaks {@link COMBO_ID_PATTERN}, or another combo has it. */
export type ComboIdIssue = 'invalid' | 'taken'

/**
 * Derive a combo id from its display name: lowercase ASCII letters and digits,
 * other runs joined by single hyphens, at most 64 characters.
 * @param name - the display name as typed.
 * @returns the slug; empty when the name has no ASCII letter or digit.
 */
export function comboSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+/u, '').slice(0, 64).replace(/-+$/u, '')
}

/**
 * Check a combo id before saving.
 * @param id - the id as the editor holds it.
 * @param taken - ids of the other combos.
 * @returns the problem, or undefined when the id can be saved.
 */
export function comboIdIssue(id: string, taken: readonly string[]): ComboIdIssue | undefined {
  if (!COMBO_ID_PATTERN.test(id)) return 'invalid'
  return taken.includes(id) ? 'taken' : undefined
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

  /**
   * Persist every combo in one write.
   * @param combos - the complete next combo list, in order.
   * @returns whether the Host accepted the write; false when another write was pending.
   */
  async setCombos(combos: readonly ComboConfig[]): Promise<boolean> {
    if (this.state.getSnapshot().busy) return false
    await this.write('combos', combos)
    return !this.state.getSnapshot().failed
  }

  /**
   * Persist one advanced field.
   * @param field - the field inside the `llm-fallback` section.
   * @param value - its next value.
   * @returns completion after the write settles.
   */
  setOption<F extends FallbackOption>(field: F, value: NonNullable<FallbackConfig[F]>): Promise<void> {
    return this.write(field, value)
  }
}
