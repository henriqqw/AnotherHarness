import { afterEach, describe, expect, expectTypeOf, it } from 'vitest'
import { createUserMessage, ReasoningEffortId } from '@squidharness/squid-llm'
import { SessionId } from '@squidharness/squid-session'
import type { SessionEventMap } from '@squidharness/squid-session'
import type { LlmFallbackEventData } from '@squidharness/squid-llm-fallback/types'
import {
  agentOnPrimary,
  eventTypes,
  events,
  fallbackEvents,
  harness,
  quota,
  rateLimit,
  text,
  turn,
  type Harness,
} from './harness.ts'

const NOW = 1_000_000

let h: Harness | undefined

afterEach(async () => {
  await h?.dispose()
  h = undefined
})

it('keeps the browser-safe payload identical to the session event', () => {
  expectTypeOf<LlmFallbackEventData>().toEqualTypeOf<SessionEventMap['llm/fallback']>()
})

describe('switch', () => {
  it('AC-1 retries the same turn and step on the first chain entry and logs the switch before the request', async () => {
    h = await harness([rateLimit(), text('from f')], {
      config: { chain: [{ provider: 'f', model: 'fm' }] },
      now: () => NOW,
    })
    const agent = await agentOnPrimary(h, 'ac-1')

    expect(h.adapter.requests.map(request => `${request.provider}/${request.model}`)).toEqual(['p/m', 'f/fm'])
    const [switched] = fallbackEvents(agent)
    expect(switched).toEqual({
      fallbackId: expect.any(String) as string,
      phase: 'switched',
      turn: 1,
      step: 1,
      from: { provider: 'p', model: 'm' },
      to: { provider: 'f', model: 'fm' },
      primary: { provider: 'p', model: 'm' },
      failure: { message: 'slow down', code: 'RATE_LIMIT', status: 429 },
      cooldownUntil: NOW + 300_000,
      skipped: [],
    })
    const log = events(agent)
    const fallbackAt = log.findIndex(event => event.type === 'llm/fallback')
    const header = log.findIndex((event, index) => index > fallbackAt && event.type === 'request/header')
    const context = log.findIndex((event, index) => index > fallbackAt && event.type === 'request/context')
    expect(header).toBeGreaterThan(fallbackAt)
    expect(log[header]).toMatchObject({ data: { reason: 'change', header: { config: { provider: 'f', model: 'fm' } } } })
    expect(log[context]).toMatchObject({ data: { provider: 'f', model: 'fm' } })
    expect(eventTypes(agent).filter(type => type === 'step/start')).toHaveLength(1)
    expect(log.at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
  })

  it('AC-1 keeps serving the fallback for later steps and turns while the primary cools', async () => {
    h = await harness([quota(), text('one'), text('two')], {
      config: { chain: [{ provider: 'f', model: 'fm' }] },
      now: () => NOW,
    })
    const agent = await agentOnPrimary(h, 'ac-1-sticky')
    await turn(agent, 'again')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'f', 'f'])
    expect(fallbackEvents(agent)).toHaveLength(1)
  })

  it('AC-3 skips cooling, unroutable, too-small, and text-only entries in chain order', async () => {
    h = await harness([rateLimit(), text('from g')], {
      config: {
        chain: [
          { provider: 'p', model: 'm' },
          { provider: 'nope', model: 'x' },
          { provider: 'f', model: 'small' },
          { provider: 'f', model: 'text-only' },
          { provider: 'g', model: 'gm' },
        ],
      },
      now: () => NOW,
    })
    h.adapter.models.set('f/small', { context: { contextWindow: 10 } })
    h.adapter.models.set('f/text-only', { inputModalities: ['text'] })
    const agent = await h.ctx.agentLoop.create(
      SessionId('ac-3'),
      { provider: 'p', model: 'm' },
    )
    const pressure = h.ctx.sessionProjections
    const snapshot = pressure.snapshot.bind(pressure)
    pressure.snapshot = (session, keys) => {
      const result = snapshot(session, keys)
      return keys?.includes('contextPressure') === true
        ? { ...result, values: { ...result.values, contextPressure: { projectedTokens: 1_000 } } }
        : result
    }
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

    expect(fallbackEvents(agent)[0]).toMatchObject({
      phase: 'switched',
      to: { provider: 'g', model: 'gm' },
      skipped: [
        { route: { provider: 'p', model: 'm' }, reason: 'cooling' },
        { route: { provider: 'nope', model: 'x' }, reason: 'unroutable' },
        { route: { provider: 'f', model: 'small' }, reason: 'context-window' },
        { route: { provider: 'f', model: 'text-only' }, reason: 'image-input' },
      ],
    })
  })

  it('AC-3 admits a text-only entry when allowTextOnlyWithImages is on, and never skips on unknown capacity', async () => {
    h = await harness([rateLimit(), text('ok')], {
      config: { chain: [{ provider: 'f', model: 'text-only' }], allowTextOnlyWithImages: true },
      now: () => NOW,
    })
    h.adapter.models.set('f/text-only', { inputModalities: ['text'], context: { contextWindow: 10 } })
    const agent = await agentOnPrimary(h, 'ac-3-allow')

    expect(fallbackEvents(agent)[0]).toMatchObject({ phase: 'switched', skipped: [] })
  })

  it('AC-3 writes one exhausted event and ends the turn with the original failure when no entry remains', async () => {
    h = await harness([rateLimit(), rateLimit()], {
      config: { chain: [{ provider: 'f', model: 'fm' }, { provider: 'nope', model: 'x' }] },
      now: () => NOW,
    })
    const agent = await agentOnPrimary(h, 'ac-3-exhausted')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'f'])
    const [switched, exhausted] = fallbackEvents(agent)
    expect(switched?.phase).toBe('switched')
    expect(exhausted).toEqual({
      fallbackId: switched?.fallbackId,
      phase: 'exhausted',
      turn: 1,
      step: 1,
      from: { provider: 'f', model: 'fm' },
      primary: { provider: 'p', model: 'm' },
      failure: { message: 'slow down', code: 'RATE_LIMIT', status: 429 },
      cooldownUntil: NOW + 300_000,
      skipped: [
        { route: { provider: 'f', model: 'fm' }, reason: 'cooling' },
        { route: { provider: 'nope', model: 'x' }, reason: 'unroutable' },
      ],
    })
    expect(events(agent).at(-1)).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'error', error: { code: 'RATE_LIMIT' } } },
    })
  })

  it('AC-3 mints its own id for an exhausted chain outside an episode', async () => {
    h = await harness([rateLimit()], {
      config: { chain: [{ provider: 'p', model: 'm' }] },
      now: () => NOW,
    })
    const agent = await agentOnPrimary(h, 'ac-3-alone')

    const [exhausted] = fallbackEvents(agent)
    expect(exhausted).toMatchObject({
      phase: 'exhausted',
      fallbackId: expect.any(String) as string,
      skipped: [{ route: { provider: 'p', model: 'm' }, reason: 'cooling' }],
    })
    expect(h.ctx.sessionProjections.snapshot(agent.session, ['llmFallback']).values.llmFallback).toEqual({})
  })

  it('AC-13 sends an offered chain effort and drops an unoffered one and the inherited primary effort', async () => {
    h = await harness([rateLimit(), rateLimit(), text('ok')], {
      config: {
        chain: [
          { provider: 'f', model: 'fm', reasoningEffort: 'high' },
          { provider: 'g', model: 'gm', reasoningEffort: 'max' },
        ],
      },
      now: () => NOW,
    })
    const effort = (id: string) => ({ id: ReasoningEffortId(id), name: id })
    h.adapter.models.set('p/m', { reasoning: { efforts: [effort('low'), effort('high')] } })
    h.adapter.models.set('f/fm', { reasoning: { efforts: [effort('high')] } })
    h.adapter.models.set('g/gm', { reasoning: { efforts: [effort('low')], defaultEffort: ReasoningEffortId('low') } })
    const agent = await h.ctx.agentLoop.create(
      SessionId('ac-13'),
      { provider: 'p', model: 'm', reasoningEffort: ReasoningEffortId('low') },
    )
    await turn(agent, 'go')

    expect(h.adapter.requests.map(({ provider, reasoningEffort }) => [provider, reasoningEffort])).toEqual([
      ['p', 'low'],
      ['f', 'high'],
      ['g', 'low'],
    ])
    const [first, second] = fallbackEvents(agent)
    expect(first).toMatchObject({ from: { provider: 'p', model: 'm', reasoningEffort: 'low' }, to: { reasoningEffort: 'high' } })
    expect(second?.to).toEqual({ provider: 'g', model: 'gm' })
    expect(events(agent).at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
  })
})
