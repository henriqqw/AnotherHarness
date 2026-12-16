import { afterEach, describe, expect, it } from 'vitest'
import { updateVolatile } from '@squidharness/cosmokit'
import type { Agent } from '@squidharness/squid-agent'
import { SessionId } from '@squidharness/squid-session'
import * as fallback from '../src/index.ts'
import { routeKey } from '../src/index.ts'
import {
  comboEvents,
  controllerSelection,
  efforts,
  events,
  fallbackEvents,
  harness,
  quota,
  rateLimit,
  text,
  turn,
  type Harness,
  type ScriptEntry,
} from './harness.ts'

const NOW = 1_000_000
const A = { provider: 'p', model: 'a' }
const B = { provider: 'f', model: 'b' }
const WORK: fallback.ModelCombo = { id: 'work', name: 'Work', entries: [A, { ...B, reasoningEffort: 'high' }] }

let h: Harness | undefined

afterEach(async () => {
  await h?.dispose()
  h = undefined
})

async function comboHarness(entries: ScriptEntry[], config: fallback.ConfigInput = {}): Promise<Harness> {
  return await harness(entries, { config: { combos: [WORK], ...config }, now: () => NOW })
}

async function comboAgent(mounted: Harness, id: string): Promise<Agent> {
  return await mounted.ctx.agentLoop.create(SessionId(id), { provider: 'combo', model: 'work' })
}

function sent(mounted: Harness): string[] {
  return mounted.adapter.requests.map(request => `${request.provider}/${request.model}`)
}

describe('combo switch', () => {
  it('AC-7 retries the same step on the next entry after a configured failure and stores the cooldown', async () => {
    h = await comboHarness([rateLimit(30_000), text('from b')])
    h.adapter.models.set('f/b', { reasoning: efforts('high') })
    const agent = await comboAgent(h, 'ac-7')
    await turn(agent, 'go')

    expect(h.adapter.requests.map(({ system: _system, ...route }) => route)).toEqual([A, { ...B, reasoningEffort: 'high' }])
    const switched = comboEvents(agent)[1]
    expect(switched).toEqual({
      comboId: 'work',
      phase: 'switched',
      turn: 1,
      step: 1,
      from: A,
      to: { ...B, reasoningEffort: 'high' },
      failure: { message: 'slow down', code: 'RATE_LIMIT', status: 429, providerRetryAfterMs: 30_000 },
      cooldownUntil: NOW + 30_000,
      skipped: [{ route: A, reason: 'cooling' }],
    })
    const log = events(agent)
    const switchedAt = log.findIndex(event => event.type === 'llm/combo' && event.data.phase === 'switched')
    const retryHeader = log.findIndex((event, index) => index > switchedAt && event.type === 'request/header')
    expect(log[retryHeader]).toMatchObject({ data: { header: { config: { provider: 'f', model: 'b' } } } })
    expect(log.filter(event => event.type === 'step/start')).toHaveLength(1)
    expect(h.ctx.sessionProjections.stateOf(agent.session, 'llmFallback')).toEqual({
      combo: { id: 'work', route: { ...B, reasoningEffort: 'high' }, returnAt: NOW + 30_000 },
      cooldowns: { [routeKey(A)]: NOW + 30_000 },
    })
    expect(events(agent).at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
  })

  it('AC-7 leaves a failure outside the configured codes terminal', async () => {
    h = await comboHarness([quota()], { codes: ['RATE_LIMIT'] })
    const agent = await comboAgent(h, 'ac-7-code')
    await turn(agent, 'go')

    expect(sent(h)).toEqual(['p/a'])
    expect(comboEvents(agent).map(event => event.phase)).toEqual(['routed'])
  })

  it('AC-9 ends the turn with COMBO_EXHAUSTED and sends nothing when no entry is eligible at preparation', async () => {
    h = await comboHarness([])
    h.adapter.onResolve = () => {
      throw new Error('offline')
    }
    const agent = await comboAgent(h, 'ac-9')
    await turn(agent, 'go')

    expect(h.adapter.requests).toEqual([])
    expect(comboEvents(agent)).toEqual([{
      comboId: 'work',
      phase: 'exhausted',
      turn: 1,
      step: 1,
      skipped: [{ route: A, reason: 'unroutable' }, { route: B, reason: 'unroutable' }],
    }])
    const log = events(agent)
    expect(log.some(event => event.type === 'request/header')).toBe(false)
    expect(log.at(-1)).toMatchObject({
      type: 'turn/end',
      data: {
        reason: {
          kind: 'error',
          error: {
            code: 'COMBO_EXHAUSTED',
            message: 'no model in combo "Work" is available: p/a unroutable, f/b unroutable',
          },
        },
      },
    })
  })

  it('AC-9 keeps the original failure terminal when the failing entry leaves no eligible entry', async () => {
    h = await comboHarness([rateLimit()])
    h.adapter.onResolve = (provider) => {
      if (provider === 'f') throw new Error('offline')
    }
    const agent = await comboAgent(h, 'ac-9-failure')
    await turn(agent, 'go')

    expect(sent(h)).toEqual(['p/a'])
    expect(comboEvents(agent)[1]).toEqual({
      comboId: 'work',
      phase: 'exhausted',
      turn: 1,
      step: 1,
      from: A,
      failure: { message: 'slow down', code: 'RATE_LIMIT', status: 429 },
      cooldownUntil: NOW + 300_000,
      skipped: [{ route: A, reason: 'cooling' }, { route: B, reason: 'unroutable' }],
    })
    expect(h.ctx.sessionProjections.stateOf(agent.session, 'llmFallback')).toEqual({
      combo: { id: 'work', route: A, returnAt: NOW + 300_000 },
      cooldowns: { [routeKey(A)]: NOW + 300_000 },
    })
    expect(events(agent).at(-1)).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'error', error: { code: 'RATE_LIMIT' } } },
    })
  })

  it('AC-9 fails a request for an empty or undeclared combo before sending', async () => {
    h = await comboHarness([], { combos: [WORK, { id: 'draft', name: 'Draft', entries: [] }] })
    const draft = await h.ctx.agentLoop.create(SessionId('ac-9-draft'), { provider: 'combo', model: 'draft' })
    const missing = await h.ctx.agentLoop.create(SessionId('ac-9-missing'), { provider: 'combo', model: 'missing' })
    await turn(draft, 'go')
    await turn(missing, 'go')

    expect(h.adapter.requests).toEqual([])
    expect(events(draft).at(-1)).toMatchObject({ data: { reason: { kind: 'error', error: { code: 'COMBO_EMPTY' } } } })
    expect(events(missing).at(-1)).toMatchObject({ data: { reason: { kind: 'error', error: { code: 'UNKNOWN_MODEL' } } } })
    expect(comboEvents(draft)).toEqual([])
  })

  it('AC-10 never consults the global chain for a combo, and applies it again after an ordinary pick', async () => {
    h = await comboHarness([rateLimit(), rateLimit(), text('from g')], { chain: [{ provider: 'g', model: 'gm' }] })
    h.adapter.onResolve = (provider, model) => {
      if (provider === 'f' && model === 'b') throw new Error('offline')
    }
    const agent = await comboAgent(h, 'ac-10')
    const select = controllerSelection(agent)
    await turn(agent, 'go')

    expect(sent(h)).toEqual(['p/a'])
    expect(fallbackEvents(agent)).toEqual([])

    select({ provider: 'f', model: 'fm' })
    await turn(agent, 'ordinary')

    expect(sent(h)).toEqual(['p/a', 'f/fm', 'g/gm'])
    expect(fallbackEvents(agent).map(event => event.phase)).toEqual(['switched'])
    expect(comboEvents(agent).map(event => event.phase)).toEqual(['routed', 'exhausted'])
  })

  it('AC-10 passes the serving entry through as an ordinary route once its combo is removed', async () => {
    h = await comboHarness([text('on a'), rateLimit(), text('from g')], { chain: [{ provider: 'g', model: 'gm' }] })
    const agent = await comboAgent(h, 'ac-10-removed')
    await turn(agent, 'go')
    updateVolatile(h.config.combos, fallback.Config({ combos: [] }).combos)
    await turn(agent, 'after removal')

    expect(sent(h)).toEqual(['p/a', 'p/a', 'g/gm'])
    expect(comboEvents(agent).map(event => event.phase)).toEqual(['routed'])
    expect(fallbackEvents(agent).map(event => event.phase)).toEqual(['switched'])
  })

  it('writes nothing when the turn is cancelled while a combo request is resolved', async () => {
    h = await comboHarness([])
    const agent = await comboAgent(h, 'combo-cancelled')
    h.adapter.onResolve = () => {
      agent.cancel({ kind: 'user' })
    }
    await turn(agent, 'go')

    expect(comboEvents(agent)).toEqual([])
    expect(events(agent).at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'aborted' } } })
  })

  it('writes nothing when the turn is cancelled during a combo switch decision', async () => {
    h = await comboHarness([rateLimit()])
    const agent = await comboAgent(h, 'combo-switch-cancelled')
    h.adapter.onResolve = (provider) => {
      if (provider === 'f') agent.cancel({ kind: 'user' })
    }
    await turn(agent, 'go')

    expect(comboEvents(agent).map(event => event.phase)).toEqual(['routed'])
    expect(events(agent).at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'aborted' } } })
  })
})
