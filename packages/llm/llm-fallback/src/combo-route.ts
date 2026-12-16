/**
 * The virtual `combo` provider route: one model per named combo, so a combo is
 * selectable wherever a model is. Agent requests are rewritten to a concrete
 * entry before they reach it; only direct callers stream through it.
 *
 * @module @anotherharness/ah-llm-fallback/combo-route
 */

import type { Context } from '@anotherharness/cordis'
import {
  COMBO_EMPTY_CODE,
  COMBO_EXHAUSTED_CODE,
  LlmAdapter,
  LlmError,
  ReasoningEffortId,
  type GenerateOptions,
  type LlmModelInfo,
  type LlmProviderInfo,
  type LlmResolvedModelInfo,
  type StreamChunk,
} from '@anotherharness/ah-llm'

/** Provider route under which every combo is selected as model `<id>`. */
export const COMBO_PROVIDER = 'combo'

/** One entry of a combo or of the global chain. */
export interface FallbackChainEntry {
  /** Registered provider route. */
  provider: string
  /** Provider-owned model id. */
  model: string
  /** Effort to request when the model offers it; otherwise the model's default applies. */
  reasoningEffort?: string
}

/** One named, ordered list of routes the user selects like a model. */
export interface ModelCombo {
  /** Model id of the combo under the `combo` route. */
  id: string
  /** Display name. */
  name: string
  /** Routes tried in order; empty keeps the combo as an unoffered draft. */
  entries: FallbackChainEntry[]
}

/** A combo as one decision reads it from the live Config. */
export interface ComboSnapshot {
  readonly id: string
  readonly name: string
  readonly entries: readonly FallbackChainEntry[]
}

/**
 * Find a declared combo, refusing undeclared and empty ones.
 * @param combos - the current Config value.
 * @param id - model id under the `combo` route.
 * @returns the combo with at least one entry.
 * @throws LlmError `UNKNOWN_MODEL` for an undeclared id, `COMBO_EMPTY` for a combo without entries.
 */
export function requireCombo(combos: readonly ComboSnapshot[], id: string): ComboSnapshot {
  const combo = combos.find(candidate => candidate.id === id)
  if (combo === undefined) throw new LlmError(`no model combo is named "${id}"`, 'UNKNOWN_MODEL')
  if (combo.entries.length === 0) throw new LlmError(`model combo "${combo.name}" has no entries`, COMBO_EMPTY_CODE)
  return combo
}

/**
 * The route and effort a request to one entry carries: the entry's effort
 * when the resolved model offers it, otherwise the model's default.
 * @param entry - one combo or chain entry.
 * @param info - the entry's resolved model metadata.
 * @returns the provider/model pair, with the effort when offered.
 */
export function offeredRoute(
  entry: FallbackChainEntry,
  info: LlmResolvedModelInfo,
): { provider: string; model: string; reasoningEffort?: ReasoningEffortId } {
  const requested = entry.reasoningEffort
  const offered = requested !== undefined && info.reasoning?.efforts.some(effort => effort.id === requested) === true
  return offered
    ? { provider: entry.provider, model: entry.model, reasoningEffort: ReasoningEffortId(requested) }
    : { provider: entry.provider, model: entry.model }
}

/** Adapter of the virtual `combo` route; it reads the live Config at every call. */
export class ComboAdapter extends LlmAdapter {
  /**
   * @param ctx - plugin context whose `llm` service resolves and streams the entries.
   * @param combos - reader of the current Config value.
   */
  constructor(private readonly ctx: Context, private readonly combos: () => readonly ComboSnapshot[]) {
    super()
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: 'Combos', virtual: true }
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const listed = new Map<string, Promise<readonly LlmModelInfo[]>>()
    const namesOf = (route: string): Promise<readonly LlmModelInfo[]> => {
      let models = listed.get(route)
      if (models === undefined) {
        // An unregistered or failing provider still names its entries by model id.
        models = this.ctx.llm.listModels(route).catch(() => [])
        listed.set(route, models)
      }
      return models
    }
    const models: LlmModelInfo[] = []
    for (const combo of this.combos()) {
      if (combo.entries.length === 0) continue
      const names = await Promise.all(combo.entries.map(async (entry) => {
        const model = (await namesOf(entry.provider)).find(candidate => candidate.id === entry.model)
        return model?.name ?? entry.model
      }))
      models.push({ provider, id: combo.id, name: combo.name, description: names.join(' → ') })
    }
    return models
  }

  override async resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
    const combo = requireCombo(this.combos(), model)
    const resolved = await this.firstResolvable(combo, signal)
    const info = resolved?.info
    return {
      provider,
      id: combo.id,
      name: combo.name,
      ...info?.context === undefined ? {} : { context: { ...info.context } },
      ...info?.defaultMaxTokens === undefined ? {} : { defaultMaxTokens: info.defaultMaxTokens },
      ...info?.inputModalities === undefined ? {} : { inputModalities: [...info.inputModalities] },
    }
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const combo = requireCombo(this.combos(), options.model)
    const resolved = await this.firstResolvable(combo, options.signal)
    if (resolved === undefined) {
      throw new LlmError(`no model in combo "${combo.name}" is available: no entry resolves`, COMBO_EXHAUSTED_CODE)
    }
    const { reasoningEffort: _combo, ...rest } = options
    yield * this.ctx.llm.stream({ ...rest, ...offeredRoute(resolved.entry, resolved.info) })
  }

  private async firstResolvable(
    combo: ComboSnapshot,
    signal: AbortSignal | undefined,
  ): Promise<{ entry: FallbackChainEntry; info: LlmResolvedModelInfo } | undefined> {
    for (const entry of combo.entries) {
      try {
        return { entry, info: await this.ctx.llm.resolveModelInfo(entry.provider, entry.model, signal) }
      } catch (error: unknown) {
        this.ctx.logger.debug('llm-fallback: combo %s entry %s/%s does not resolve: %o', combo.id, entry.provider, entry.model, error)
      }
    }
    return undefined
  }
}
