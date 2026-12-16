import { afterEach, describe, expect, it } from 'vitest'
import { assembleContextFor } from '@squidharness/squid-agent'
import type { Agent } from '@squidharness/squid-agent'
import { createUserMessage } from '@squidharness/squid-llm'
import { SessionId } from '@squidharness/squid-session'
import * as fallback from '../src/index.ts'
import { ComboId, routeKey } from '../src/index.ts'
import {
  comboEvents,
  controllerSelection,
  efforts,
  events,
  harness,
  rateLimit,
  text,
  turn,
  type Harness,
  type ScriptEntry,
} from './harness.ts'

const NOW = 1_000_000
const A = { provider: 'p', model: 'a' }
const B = { provider: 'f', model: 'b' }
const WORK: fallback.ModelCombo = {
  id: 'work',
  name: 'Work',
  entries: [{ ...A, reasoningEffort: 'high' }, B],
}

let h: Harness | undefined
let clock = NOW

afterEach(async () => {
  await h?.dispose()
  h = undefined
  clock = NOW
})

async function comboHarness(entries: ScriptEntry[], config: fallback.ConfigInput = {}): Promise<Harness> {
  return await harness(entries, {
    config: { combos: [WORK], ...config },
    now: () => clock,
    before: (ctx) => {
      ctx.systemPrompt.section({ name: 'route', order: 0, text: 'route={{provider}}/{{model}}' })
    },
  })
}

async function comboAgent(mounted: Harness, id: string): Promise<Agent> {
  return await mounted.ctx.agentLoop.create(SessionId(id), { provider: 'combo', model: 'work' })
}

function sent(mounted: Harness): string[] {
  return mounted.adapter.requests.map(request => `${request.provider}/${request.model}`)
}

/** Index of the first event of `type` after `from`. */
function indexAfter(agent: Agent, type: string, from: number): number {
  return events(agent).findIndex((event, index) => index > from && event.type === type)
}

describe('combo routing', () => {
  it('AC-5 routes to the first entry with its offered effort and logs the routing once before its header', async () => {
    h = await comboHarness([text('one'), text('two')])
    h.adapter.models.set('p/a', { reasoning: efforts('low', 'high') })
    const agent = await comboAgent(h, 'ac-5')
    await turn(agent, 'go')
    await turn(agent, 'again')

    expect(h.adapter.requests.map(({ system: _system, ...route }) => route)).toEqual([
      { ...A, reasoningEffort: 'high' },
      { ...A, reasoningEffort: 'high' },
    ])
    expect(comboEvents(agent)).toEqual([{
      comboId: ComboId('work'),
      phase: 'routed',
      turn: 1,
      step: 1,
      to: { ...A, reasoningEffort: 'high' },
      skipped: [],
    }])
    const routedAt = events(agent).findIndex(event => event.type === 'llm/combo')
    expect(indexAfter(agent, 'request/header', -1)).toBeGreaterThan(routedAt)
    expect(h.ctx.sessionProjections.snapshot(agent.session, ['llmFallback']).values.llmFallback).toEqual({
      combo: { id: 'work', route: { ...A, reasoningEffort: 'high' } },
    })
  })

  it('AC-5 routes an explicit combo pick at every step and asks the default effort when the model offers none', async () => {
    h = await comboHarness([text('one'), text('two'), text('three')])
    const agent = await h.ctx.agentLoop.create(SessionId('ac-5-pick'), { provider: 'g', model: 'gm' })
    const select = controllerSelection(agent)
    await turn(agent, 'go')
    select({ provider: 'combo', model: 'work' })
    await turn(agent, 'combo')
    await turn(agent, 'again')

    expect(sent(h)).toEqual(['g/gm', 'p/a', 'p/a'])
    expect(h.adapter.requests[1]).not.toHaveProperty('reasoningEffort')
    expect(comboEvents(agent)).toEqual([{ comboId: 'work', phase: 'routed', turn: 2, step: 1, to: A, skipped: [] }])
  })

  it.each<[string, (mounted: Harness) => void, fallback.FallbackSkipReason]>([
    ['unroutable', (mounted) => {
      mounted.adapter.onResolve = (provider) => {
        if (provider === 'p') throw new Error('p is gone')
      }
    }, 'unroutable'],
    ['too small for the projected context', (mounted) => {
      mounted.adapter.models.set('p/a', { context: { contextWindow: 10 } })
      const pressure = mounted.ctx.sessionProjections
      const snapshot = pressure.snapshot.bind(pressure)
      pressure.snapshot = (session, keys) => {
        const result = snapshot(session, keys)
        return keys?.includes('contextPressure') === true
          ? { ...result, values: { ...result.values, contextPressure: { projectedTokens: 1_000 } } }
          : result
      }
    }, 'context-window'],
    ['text-only while the request carries images', (mounted) => {
      mounted.adapter.models.set('p/a', { inputModalities: ['text'] })
    }, 'image-input'],
  ])('AC-6 routes past an entry that is %s and lists its reason', async (_label, arrange, reason) => {
    h = await comboHarness([text('from b')])
    const agent = await comboAgent(h, `ac-6-${reason}`)
    arrange(h)
    agent.followup(createUserMessage({
      content: [
        { type: 'text', text: 'look' },
        {
          type: 'image',
          attachment: {
            // The scripted adapter never reads attachment bytes.
            attachmentId: `sha256:${'a'.repeat(64)}` as never,
            mediaType: 'image/png',
            bytes: 1,
            width: 1,
            height: 1,
          },
        },
      ],
      source: { kind: 'user' },
    }))
    await agent.whenIdle()

    expect(sent(h)).toEqual(['f/b'])
    expect(comboEvents(agent)).toEqual([{ comboId: 'work', phase: 'routed', turn: 1, step: 1, to: B, skipped: [{ route: A, reason }] }])
  })

  it('AC-6 routes past a cooling entry after a new pick and shows when it returns', async () => {
    h = await comboHarness([rateLimit(60_000), text('from b'), text('still b')])
    const agent = await comboAgent(h, 'ac-6-cooling')
    const select = controllerSelection(agent)
    await turn(agent, 'go')
    select({ provider: 'combo', model: 'work' })
    await turn(agent, 'again')

    expect(sent(h)).toEqual(['p/a', 'f/b', 'f/b'])
    expect(comboEvents(agent).at(-1)).toEqual({
      comboId: 'work',
      phase: 'routed',
      turn: 2,
      step: 1,
      to: B,
      skipped: [{ route: A, reason: 'cooling' }],
    })
    expect(h.ctx.sessionProjections.snapshot(agent.session, ['llmFallback']).values.llmFallback).toEqual({
      combo: { id: 'work', route: B, returnAt: NOW + 60_000 },
    })
  })

  it('AC-8 returns to an earlier entry once its cooldown ends, and never within the step it failed in', async () => {
    h = await comboHarness([rateLimit(1_000), text('from b'), text('b again'), text('back on a')])
    const agent = await comboAgent(h, 'ac-8')
    h.adapter.onResolve = (provider) => {
      // The clock passes A's cooldown inside the failed step; the failure still excludes A there.
      if (provider === 'f') clock = NOW + 5_000
    }
    await turn(agent, 'go')
    h.adapter.onResolve = undefined
    clock = NOW + 500
    await turn(agent, 'during cooldown')
    clock = NOW + 2_000
    await turn(agent, 'after cooldown')

    expect(sent(h)).toEqual(['p/a', 'f/b', 'f/b', 'p/a'])
    expect(comboEvents(agent).map(({ phase, from, to }) => ({ phase, from, to }))).toEqual([
      { phase: 'routed', from: undefined, to: A },
      { phase: 'switched', from: A, to: B },
      { phase: 'routed', from: B, to: A },
    ])
  })

  it('AC-11 names the routed entry in the system prompt and adds no model-change notice across entry changes', async () => {
    h = await comboHarness([rateLimit(1_000), text('from b'), text('back on a')])
    const agent = await h.ctx.agentLoop.create(SessionId('ac-11'), { provider: 'p', model: 'a' })
    const select = controllerSelection(agent)
    select({ provider: 'combo', model: 'work' })
    await turn(agent, 'go')
    clock = NOW + 2_000
    await turn(agent, 'later')

    expect(h.adapter.requests.map(request => request.system)).toEqual([
      expect.stringContaining('route=p/a'),
      // A switched attempt keeps the system prompt of its step.
      expect.stringContaining('route=p/a'),
      expect.stringContaining('route=p/a'),
    ])
    const assembled = await h.ctx.systemPrompt.assemble(assembleContextFor(agent))
    expect(assembled.variables).toMatchObject({ provider: 'p', model: 'a' })
    expect(JSON.stringify(events(agent))).not.toContain('[model changed')
  })

  it('AC-11 names the next eligible entry while the first cools, and leaves other routes alone', async () => {
    h = await comboHarness([rateLimit(60_000), text('from b'), text('b again'), text('other')])
    const agent = await comboAgent(h, 'ac-11-cooling')
    const select = controllerSelection(agent)
    await turn(agent, 'go')
    await turn(agent, 'again')
    select({ provider: 'g', model: 'gm' })
    await turn(agent, 'other model')

    expect(h.adapter.requests.map(request => request.system)).toEqual([
      expect.stringContaining('route=p/a'),
      expect.stringContaining('route=p/a'),
      expect.stringContaining('route=f/b'),
      expect.stringContaining('route=g/gm'),
    ])
    expect(h.ctx.sessionProjections.stateOf(agent.session, 'llmFallback')).toEqual({
      cooldowns: { [routeKey(A)]: NOW + 60_000 },
    })
  })

  it('AC-11 keeps the assembled route when no entry is eligible at assembly time', async () => {
    h = await comboHarness([])
    h.adapter.onResolve = () => {
      throw new Error('offline')
    }
    const agent = await comboAgent(h, 'ac-11-none')

    const assembled = await h.ctx.systemPrompt.assemble(assembleContextFor(agent))
    expect(assembled.variables).toMatchObject({ provider: 'combo', model: 'work' })
  })

  it('AC-11 leaves an assembly without a selected route alone', async () => {
    h = await comboHarness([])
    const agent = await h.ctx.agentLoop.create(SessionId('ac-11-unrouted'), {})

    const assembled = await h.ctx.systemPrompt.assemble(assembleContextFor(agent))
    expect(assembled.variables.provider).toBeUndefined()
  })
})
