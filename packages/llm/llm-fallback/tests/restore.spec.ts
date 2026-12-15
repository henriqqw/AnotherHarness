import { afterEach, describe, expect, it } from 'vitest'
import { updateVolatile } from '@anotherharness/cosmokit'
import { assembleContextFor } from '@anotherharness/ah-agent'
import { SessionId } from '@anotherharness/ah-session'
import * as fallback from '../src/index.ts'
import { FallbackId } from '../src/index.ts'
import {
  agentOnPrimary,
  events,
  fallbackEvents,
  harness,
  rateLimit,
  text,
  turn,
  type Harness,
} from './harness.ts'

const NOW = 1_000_000
const COOLDOWN = 300_000

let h: Harness | undefined
let clock = NOW

afterEach(async () => {
  await h?.dispose()
  h = undefined
  clock = NOW
})

async function switchedHarness(
  entries: Parameters<typeof harness>[0],
  config: fallback.ConfigInput = {},
): Promise<Harness> {
  const mounted = await harness([rateLimit(), text('from f'), ...entries], {
    config: { chain: [{ provider: 'f', model: 'fm' }], ...config },
    now: () => clock,
    before: (ctx) => {
      ctx.systemPrompt.section({ name: 'route', order: 0, text: 'route={{provider}}/{{model}}' })
    },
  })
  return mounted
}

describe('restore', () => {
  it('AC-4 returns to the primary on the first step of a later turn once its cooldown ended', async () => {
    h = await switchedHarness([text('back on p')])
    const agent = await agentOnPrimary(h, 'ac-4')
    clock = NOW + COOLDOWN
    await turn(agent, 'later')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'f', 'p'])
    expect(h.adapter.requests[2]?.system).toContain('route=p/m')
    const [switched, restored] = fallbackEvents(agent)
    expect(restored).toEqual({
      fallbackId: switched?.fallbackId,
      phase: 'restored',
      turn: 2,
      step: 1,
      from: { provider: 'f', model: 'fm' },
      to: { provider: 'p', model: 'm' },
      primary: { provider: 'p', model: 'm' },
      skipped: [],
    })
    const log = events(agent)
    const restoredAt = log.findIndex(event => event.type === 'llm/fallback' && event.data.phase === 'restored')
    const header = log.findIndex((event, index) => index > restoredAt && event.type === 'request/header')
    expect(log[header]).toMatchObject({ data: { header: { config: { provider: 'p', model: 'm' } } } })
    expect(h.ctx.sessionProjections.snapshot(agent.session, ['llmFallback']).values.llmFallback).toEqual({})
  })

  it('AC-4 names the active route in the system prompt of later steps and turns', async () => {
    h = await switchedHarness([text('still f')])
    const agent = await agentOnPrimary(h, 'ac-4-persona')
    await turn(agent, 'later')

    expect(h.adapter.requests[2]).toMatchObject({ provider: 'f', system: expect.stringContaining('route=f/fm') as string })
  })

  it('AC-5 stays on the active route while the primary cools', async () => {
    h = await switchedHarness([text('still f')])
    const agent = await agentOnPrimary(h, 'ac-5-cooling')
    clock = NOW + COOLDOWN - 1
    await turn(agent, 'later')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'f', 'f'])
    expect(fallbackEvents(agent).map(event => event.phase)).toEqual(['switched'])
  })

  it('AC-5 stays on the active route when returnToPrimary is off', async () => {
    h = await switchedHarness([text('still f')], { returnToPrimary: false })
    const agent = await agentOnPrimary(h, 'ac-5-off')
    clock = NOW + COOLDOWN
    await turn(agent, 'later')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'f', 'f'])
    expect(fallbackEvents(agent).map(event => event.phase)).toEqual(['switched'])
  })

  it('AC-5 starts the next turn on the active route after an exhausted event while the primary cools', async () => {
    h = await harness([rateLimit(), text('from f'), rateLimit(), text('f again')], {
      config: { chain: [{ provider: 'f', model: 'fm' }] },
      now: () => clock,
    })
    const agent = await agentOnPrimary(h, 'ac-5-exhausted')
    clock = NOW + 1
    await turn(agent, 'second')
    clock = NOW + 2
    await turn(agent, 'third')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'f', 'f', 'f'])
    expect(fallbackEvents(agent).map(event => event.phase)).toEqual(['switched', 'exhausted'])
  })

  it('AC-4 switches again when the restored primary fails in the same step', async () => {
    h = await switchedHarness([rateLimit(), text('f again')])
    const agent = await agentOnPrimary(h, 'ac-4-refail')
    clock = NOW + COOLDOWN
    await turn(agent, 'later')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'f', 'p', 'f'])
    const phases = fallbackEvents(agent).map(event => event.phase)
    expect(phases).toEqual(['switched', 'restored', 'switched'])
    const [first, , second] = fallbackEvents(agent)
    expect(second?.fallbackId).not.toBe(first?.fallbackId)
  })

  it('AC-9 applies a valid live edit at the next decision without a remount', async () => {
    h = await switchedHarness([text('still f')])
    const agent = await agentOnPrimary(h, 'ac-9-live')
    updateVolatile(h.config.returnToPrimary, fallback.Config({ returnToPrimary: false }).returnToPrimary)
    clock = NOW + COOLDOWN
    await turn(agent, 'later')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'f', 'f'])
  })

  it('AC-4 rewrites between-turn assemblies to the active route and leaves agent-less assemblies alone', async () => {
    h = await switchedHarness([])
    const agent = await agentOnPrimary(h, 'ac-4-direct')

    const between = await h.ctx.systemPrompt.assemble(assembleContextFor(agent))
    expect(between.variables).toMatchObject({ provider: 'f', model: 'fm' })
    const diagnostic = await h.ctx.systemPrompt.assemble({})
    expect(diagnostic.variables.provider).toBeUndefined()
  })

  it('AC-4 restores a primary that has no recorded cooldown', async () => {
    h = await harness([text('first'), text('back on p')], { config: { chain: [{ provider: 'f', model: 'fm' }] } })
    const agent = await h.ctx.agentLoop.create(SessionId('ac-4-no-cooldown'), { provider: 'p', model: 'm' })
    agent.session.append('llm/fallback', {
      fallbackId: FallbackId('imported'),
      phase: 'switched',
      turn: 0,
      step: 1,
      from: { provider: 'p', model: 'm' },
      to: { provider: 'f', model: 'fm' },
      primary: { provider: 'p', model: 'm' },
      skipped: [],
    })
    await turn(agent, 'go')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p'])
    expect(fallbackEvents(agent).map(event => event.phase)).toEqual(['switched', 'restored'])
  })
})
