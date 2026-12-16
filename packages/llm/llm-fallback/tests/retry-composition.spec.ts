import { afterEach, describe, expect, it } from 'vitest'
import type { RequestErrorAction } from '@squidharness/squid-agent'
import { LlmError } from '@squidharness/squid-llm'
import type { NormalRetryPolicyConfig } from '@squidharness/squid-llm'
import { SessionId } from '@squidharness/squid-session'
import {
  agentOnPrimary,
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
const CHAIN = { chain: [{ provider: 'f', model: 'fm' }] }

function normal(overrides: Partial<NormalRetryPolicyConfig> = {}): NormalRetryPolicyConfig {
  return {
    mode: 'normal',
    maxRetries: 1,
    retryableCodes: ['RATE_LIMIT'],
    backoff: { initialDelayMs: 1, maxDelayMs: 10, jitterRatio: 0 },
    ...overrides,
  }
}

let h: Harness | undefined

afterEach(async () => {
  await h?.dispose()
  h = undefined
})

describe('composition with llm-retry', () => {
  it('AC-7 leaves an always-mode route to llm-retry without writing an event', async () => {
    h = await harness([rateLimit(), rateLimit(), text('same route')], {
      config: CHAIN,
      retry: { p: { mode: 'always', backoff: { initialDelayMs: 1, maxDelayMs: 1, jitterRatio: 0 } } },
      now: () => NOW,
    })
    const agent = await agentOnPrimary(h, 'ac-7')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'p', 'p'])
    expect(fallbackEvents(agent)).toEqual([])
  })

  it('AC-8 retries a short Retry-After on the same route first, then falls back once llm-retry gives up', async () => {
    h = await harness([rateLimit(1), rateLimit(1), text('from f')], {
      config: CHAIN,
      retry: { p: normal() },
      now: () => NOW,
    })
    const agent = await agentOnPrimary(h, 'ac-8-short')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'p', 'f'])
    expect(fallbackEvents(agent)[0]).toMatchObject({ phase: 'switched', cooldownUntil: NOW + 1 })
  })

  it('AC-8 falls back at once for QUOTA, which llm-retry does not retry', async () => {
    h = await harness([quota(), text('from f')], {
      config: CHAIN,
      retry: { p: normal() },
      now: () => NOW,
    })
    const agent = await agentOnPrimary(h, 'ac-8-quota')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'f'])
    expect(fallbackEvents(agent)).toHaveLength(1)
  })

  it.each(['AUTH', 'CONTEXT_WINDOW_EXCEEDED'])('AC-8 returns a %s failure unchanged without an event', async (code) => {
    h = await harness([new LlmError('refused', code)], { config: CHAIN, now: () => NOW })
    const agent = await agentOnPrimary(h, `ac-8-${code}`)

    expect(h.adapter.requests).toHaveLength(1)
    expect(fallbackEvents(agent)).toEqual([])
    expect(events(agent).at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'error', error: { code } } } })
  })

  it('AC-8 returns a downstream retry unchanged', async () => {
    let downstream = 0
    h = await harness([rateLimit(), text('same route')], { config: CHAIN, now: () => NOW })
    h.ctx.on('agent/request-error', (): Promise<RequestErrorAction> => {
      downstream += 1
      return Promise.resolve({ kind: 'retry' })
    })
    const agent = await agentOnPrimary(h, 'ac-8-downstream')

    expect(downstream).toBe(1)
    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'p'])
    expect(fallbackEvents(agent)).toEqual([])
  })

  it('AC-8 does nothing with an empty chain', async () => {
    h = await harness([rateLimit()], { now: () => NOW })
    const agent = await agentOnPrimary(h, 'ac-8-empty')

    expect(fallbackEvents(agent)).toEqual([])
  })
})

describe('lifetime', () => {
  it('writes nothing when the turn is cancelled during a switch decision', async () => {
    h = await harness([rateLimit()], { config: CHAIN, now: () => NOW })
    const agent = await h.ctx.agentLoop.create(SessionId('cancelled'), { provider: 'p', model: 'm' })
    h.adapter.onResolve = (provider) => {
      if (provider === 'f') agent.cancel({ kind: 'user' })
    }
    await turn(agent, 'go')

    expect(fallbackEvents(agent)).toEqual([])
    expect(events(agent).at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'aborted' } } })
  })

  it('writes nothing when the plugin is disposed during a switch decision', async () => {
    h = await harness([rateLimit()], { config: CHAIN, now: () => NOW })
    const mounted = h
    const agent = await h.ctx.agentLoop.create(SessionId('disposed'), { provider: 'p', model: 'm' })
    let disposing: Promise<void> | undefined
    h.adapter.onResolve = () => {
      disposing = mounted.fiber.dispose().then(() => undefined)
    }
    await turn(agent, 'go')
    await disposing

    expect(fallbackEvents(agent)).toEqual([])
    expect(h.adapter.requests).toHaveLength(1)
  })

  it('fails a callback captured before disposal without deciding', async () => {
    const captured = Promise.withResolvers<undefined>()
    let invokeCaptured: (() => Promise<RequestErrorAction>) | undefined
    h = await harness([rateLimit()], {
      config: CHAIN,
      now: () => NOW,
      before: (ctx) => {
        ctx.on('agent/request-error', (_payload, next) => new Promise<RequestErrorAction>((resolve) => {
          invokeCaptured = async () => {
            const decision = await next()
            resolve(decision)
            return decision
          }
          captured.resolve(undefined)
        }))
      },
    })
    const agent = await h.ctx.agentLoop.create(SessionId('captured'), { provider: 'p', model: 'm' })
    const idle = turn(agent, 'go')
    await captured.promise
    await h.fiber.dispose()
    if (invokeCaptured === undefined) throw new Error('request-error waterfall did not capture the fallback callback')

    expect(await invokeCaptured()).toBeUndefined()
    await idle
    expect(fallbackEvents(agent)).toEqual([])
  })
})
