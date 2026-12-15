import { afterEach, describe, expect, it, vi } from 'vitest'
import { updateVolatile } from '@anotherharness/cosmokit'
import { createUserMessage, LlmAdapter, type GenerateOptions, type StreamChunk } from '@anotherharness/ah-llm'
import * as fallback from '../src/index.ts'
import { efforts, harness, text, type Harness } from './harness.ts'

const WORK: fallback.ModelCombo = {
  id: 'work',
  name: 'Work',
  entries: [
    { provider: 'p', model: 'a', reasoningEffort: 'high' },
    { provider: 'f', model: 'b' },
  ],
}
const DRAFT: fallback.ModelCombo = { id: 'draft', name: 'Draft', entries: [] }

let h: Harness | undefined

afterEach(async () => {
  await h?.dispose()
  h = undefined
})

/**
 * Apply a live `combos` edit the way the Loader does: commit the value, then notify.
 * @param mounted - the harness.
 * @param combos - the next value.
 * @param paths - the changed volatile paths the Loader reports.
 */
function editCombos(mounted: Harness, combos: fallback.ModelCombo[], paths: string[][] = [['combos']]): void {
  updateVolatile(mounted.config.combos, fallback.Config({ combos }).combos)
  mounted.fiber.ctx.emit('loader/volatile-update', paths)
}

async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

function request(model: string): GenerateOptions {
  return {
    provider: 'combo',
    model,
    messages: [createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } })],
  }
}

describe('virtual combo route', () => {
  it('AC-1 registers the combo route marked virtual and lists only non-empty combos with their entries summary', async () => {
    h = await harness([], { config: { combos: [WORK, DRAFT] } })
    h.adapter.listed.set('p', [{ provider: 'p', id: 'a', name: 'Model A' }])

    expect(h.ctx.llm.listProviders()).toContainEqual({ id: 'combo', name: 'Combos', virtual: true })
    await expect(h.ctx.llm.listModels('combo')).resolves.toEqual([
      { provider: 'combo', id: 'work', name: 'Work', description: 'Model A → b' },
    ])
  })

  it('AC-1 names an entry of an unregistered provider by its model id', async () => {
    h = await harness([], {
      config: {
        combos: [{ id: 'gone', name: 'Gone', entries: [{ provider: 'removed', model: 'x' }, { provider: 'p', model: 'y' }, { provider: 'p', model: 'z' }] }],
      },
    })

    await expect(h.ctx.llm.listModels('combo')).resolves.toEqual([
      { provider: 'combo', id: 'gone', name: 'Gone', description: 'x → y → z' },
    ])
  })

  it('AC-1 registers no combo route while no combo is declared', async () => {
    h = await harness([], { config: { combos: [] } })

    expect(h.ctx.llm.listProviders().map(provider => provider.id)).not.toContain('combo')
  })

  it('AC-2 follows live edits without a remount and unregisters the route with the last combo', async () => {
    h = await harness([], { config: { combos: [WORK] } })
    const updated = vi.fn()
    h.ctx.on('llm/adapters-updated', updated)

    editCombos(h, [{ ...WORK, name: 'Deep work' }, { id: 'quick', name: 'Quick', entries: [{ provider: 'g', model: 'c' }] }])
    expect(updated).toHaveBeenCalledTimes(1)
    await expect(h.ctx.llm.listModels('combo')).resolves.toEqual([
      { provider: 'combo', id: 'work', name: 'Deep work', description: 'a → b' },
      { provider: 'combo', id: 'quick', name: 'Quick', description: 'c' },
    ])

    editCombos(h, [{ ...WORK, entries: [...WORK.entries].reverse() }])
    await expect(h.ctx.llm.listModels('combo')).resolves.toEqual([
      { provider: 'combo', id: 'work', name: 'Work', description: 'b → a' },
    ])

    editCombos(h, [{ ...WORK, entries: [] }])
    expect(h.ctx.llm.listProviders().map(provider => provider.id)).toContain('combo')
    await expect(h.ctx.llm.listModels('combo')).resolves.toEqual([])

    editCombos(h, [])
    expect(updated).toHaveBeenCalledTimes(4)
    expect(h.ctx.llm.listProviders().map(provider => provider.id)).not.toContain('combo')
  })

  it('AC-2 registers the dormant route on the first combo and ignores edits of other fields', async () => {
    h = await harness([])
    const updated = vi.fn()
    h.ctx.on('llm/adapters-updated', updated)

    editCombos(h, [WORK], [['chain']])
    expect(updated).not.toHaveBeenCalled()
    expect(h.ctx.llm.listProviders().map(provider => provider.id)).not.toContain('combo')

    editCombos(h, [WORK])
    expect(updated).toHaveBeenCalledTimes(1)
    await expect(h.ctx.llm.listModels('combo')).resolves.toHaveLength(1)
  })

  it('AC-2 logs and keeps the plugin when another adapter already owns the combo route', async () => {
    h = await harness([])
    class Other extends LlmAdapter {
      stream(): AsyncIterable<StreamChunk> {
        throw new Error('unused')
      }
    }
    h.ctx.llm.registerAdapter(['combo'], new Other())
    const logged = vi.spyOn(h.fiber.ctx.logger, 'error').mockImplementation(() => {})

    editCombos(h, [WORK])

    expect(logged).toHaveBeenCalledWith('llm-fallback: the combo route conflicts with an existing provider route')
    expect(h.ctx.llm.listProviders()).toContainEqual({ id: 'combo', name: 'combo' })
  })

  it('AC-13 resolves the capabilities of the first resolvable entry without reasoning metadata', async () => {
    h = await harness([], { config: { combos: [WORK, DRAFT] } })
    h.adapter.onResolve = (provider) => {
      if (provider === 'p') throw new Error('p is offline')
    }
    h.adapter.models.set('f/b', {
      context: { contextWindow: 64_000 },
      defaultMaxTokens: 4_096,
      inputModalities: ['text', 'image'],
      reasoning: efforts('high'),
    })

    await expect(h.ctx.llm.resolveModelInfo('combo', 'work')).resolves.toEqual({
      provider: 'combo',
      id: 'work',
      name: 'Work',
      context: { contextWindow: 64_000 },
      defaultMaxTokens: 4_096,
      inputModalities: ['text', 'image'],
    })
    await expect(h.ctx.llm.resolveModelInfo('combo', 'draft')).rejects.toMatchObject({ code: 'COMBO_EMPTY' })
    await expect(h.ctx.llm.resolveModelInfo('combo', 'missing')).rejects.toMatchObject({ code: 'UNKNOWN_MODEL' })
  })

  it('AC-13 returns unknown capabilities without throwing when no entry resolves', async () => {
    h = await harness([], { config: { combos: [WORK] } })
    h.adapter.onResolve = () => {
      throw new Error('offline')
    }

    await expect(h.ctx.llm.resolveModelInfo('combo', 'work')).resolves.toEqual({ provider: 'combo', id: 'work', name: 'Work' })
  })

  it('AC-13 streams a direct call from the first resolvable entry with its offered effort', async () => {
    h = await harness([text('from a')], { config: { combos: [WORK] } })
    h.adapter.models.set('p/a', { reasoning: efforts('high') })

    const chunks = await collect(h.ctx.llm.stream(request('work')))

    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
    expect(h.adapter.requests).toEqual([{ provider: 'p', model: 'a', reasoningEffort: 'high', system: undefined }])
  })

  it('AC-13 fails a direct call with COMBO_EMPTY or COMBO_EXHAUSTED when no entry can serve it', async () => {
    h = await harness([], { config: { combos: [WORK, DRAFT] } })
    h.adapter.onResolve = () => {
      throw new Error('offline')
    }

    const exhausted = await collect(h.ctx.llm.stream(request('work')))
    const empty = await collect(h.ctx.llm.stream(request('draft')))

    expect(exhausted.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'error', failure: { code: 'COMBO_EXHAUSTED' } } })
    expect(empty.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'error', failure: { code: 'COMBO_EMPTY' } } })
    expect(h.adapter.requests).toEqual([])
  })
})
