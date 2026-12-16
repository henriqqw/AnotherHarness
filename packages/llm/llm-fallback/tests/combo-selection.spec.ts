import { afterEach, describe, expect, it } from 'vitest'
import { installModelSelection } from '@squidharness/squid-agent'
import { ReasoningEffortId } from '@squidharness/squid-llm'
import { SessionId } from '@squidharness/squid-session'
import * as fallback from '../src/index.ts'
import { comboEvents, harness, rateLimit, text, turn, type Harness } from './harness.ts'

const NOW = 1_000_000
const A = { provider: 'p', model: 'a' }
const B = { provider: 'f', model: 'b' }
const WORK: fallback.ModelCombo = { id: 'work', name: 'Work', entries: [A, B] }
const DRAFT: fallback.ModelCombo = { id: 'draft', name: 'Draft', entries: [] }

let h: Harness | undefined

afterEach(async () => {
  await h?.dispose()
  h = undefined
})

/**
 * The checks `session.selectModel` makes before it writes `model/selection`:
 * the route and model are listed, and the call config resolves.
 * @param mounted - the harness.
 * @param selection - the requested selection.
 * @returns whether the selection would be accepted.
 */
async function selectable(
  mounted: Harness,
  selection: { provider: string; model: string; reasoningEffort?: ReasoningEffortId },
): Promise<boolean> {
  if (!mounted.ctx.llm.listProviders().some(provider => provider.id === selection.provider)) return false
  const models = await mounted.ctx.llm.listModels(selection.provider)
  if (!models.some(model => model.id === selection.model)) return false
  try {
    await mounted.ctx.llm.resolveCallConfig(selection)
    return true
  } catch {
    return false
  }
}

describe('combo selection', () => {
  it('AC-4 refuses an empty combo, an undeclared id, and a combo selection with an effort', async () => {
    h = await harness([], { config: { combos: [WORK, DRAFT] } })

    await expect(selectable(h, { provider: 'combo', model: 'work' })).resolves.toBe(true)
    await expect(selectable(h, { provider: 'combo', model: 'draft' })).resolves.toBe(false)
    await expect(selectable(h, { provider: 'combo', model: 'missing' })).resolves.toBe(false)
    await expect(selectable(h, { provider: 'combo', model: 'work', reasoningEffort: ReasoningEffortId('high') }))
      .resolves.toBe(false)
    await expect(h.ctx.llm.resolveCallConfig({ provider: 'combo', model: 'draft' })).rejects.toMatchObject({ code: 'COMBO_EMPTY' })
  })

  it('AC-12 resolves every request of a headless run with the fixed default through the combo', async () => {
    let clock = NOW
    h = await harness([text('one'), rateLimit(1_000), text('from b'), text('back on a')], {
      config: { combos: [WORK] },
      now: () => clock,
    })
    const agent = await h.ctx.agentLoop.create(SessionId('ac-12-headless'), { provider: 'combo', model: 'work' })
    installModelSelection(agent.ctx, { current: { provider: 'combo', model: 'work' }, assembled: undefined })
    await turn(agent, 'one')
    await turn(agent, 'two')
    clock = NOW + 2_000
    await turn(agent, 'three')

    expect(h.adapter.requests.map(request => `${request.provider}/${request.model}`)).toEqual(['p/a', 'p/a', 'f/b', 'p/a'])
    expect(comboEvents(agent).map(({ phase, from, to }) => ({ phase, from, to }))).toEqual([
      { phase: 'routed', from: undefined, to: A },
      { phase: 'switched', from: A, to: B },
      { phase: 'routed', from: B, to: A },
    ])
  })

  it('AC-12 keeps routing a default-model Session without a pending pick through the combo', async () => {
    h = await harness([text('one'), text('two')], { config: { combos: [WORK] }, now: () => NOW })
    const agent = await h.ctx.agentLoop.create(SessionId('ac-12-default'), { provider: 'combo', model: 'work' })
    await turn(agent, 'one')
    agent.session.append('llm/combo', {
      comboId: fallback.ComboId('work'),
      phase: 'switched',
      turn: 1,
      step: 1,
      from: A,
      to: A,
      failure: { message: 'slow down', code: 'RATE_LIMIT' },
      cooldownUntil: NOW + 60_000,
      skipped: [],
    })
    await turn(agent, 'two')

    expect(h.adapter.requests.map(request => `${request.provider}/${request.model}`)).toEqual(['p/a', 'f/b'])
    expect(comboEvents(agent).at(-1)).toMatchObject({ phase: 'routed', from: A, to: B, skipped: [{ route: A, reason: 'cooling' }] })
  })
})
