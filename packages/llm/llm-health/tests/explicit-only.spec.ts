import { describe, expect, it, vi } from 'vitest'
import LlmRuntime, { LlmAdapter } from '@squidharness/squid-llm'
import { listing, mount, stubFetch } from './harness.ts'

describe('explicit-only checks', () => {
  it('AC-11 sends nothing at load, on a registry change, or as time passes', async () => {
    vi.useFakeTimers()
    const { fetchStub } = stubFetch(() => Response.json({ data: [] }))
    const healthRequest = vi.spyOn(LlmRuntime.prototype, 'healthRequest')
    const { ctx } = await mount({ acme: listing('https://api.acme.test') }, {}, { acme: 'https://api.acme.test' })
    ctx.llm.registerAdapter(['late'], new (class extends LlmAdapter {
      async * stream(): AsyncIterable<never> { /* never streams */ }
    })())
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
    expect(fetchStub).not.toHaveBeenCalled()
    expect(healthRequest).not.toHaveBeenCalled()
  })

  it('AC-11 writes no event, setting, or log for a completed check', async () => {
    stubFetch(() => Response.json({ data: [{ id: 'm' }] }))
    const { ctx, service } = await mount({ acme: listing('https://api.acme.test') })
    const emit = vi.spyOn(ctx, 'emit')
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map(level => vi.spyOn(console, level))
    await service.check({ provider: 'acme' }, new AbortController().signal)
    await service.checkAll({}, new AbortController().signal)
    expect(emit).not.toHaveBeenCalled()
    for (const log of logs) expect(log).not.toHaveBeenCalled()
  })

  it('AC-24 fetches no site icon unless asked', async () => {
    vi.useFakeTimers()
    const { fetchStub } = stubFetch(() => new Response(new Uint8Array([0, 0, 1, 0, 1, 0])))
    await mount({ acme: listing('https://api.acme.test') }, {}, { acme: 'https://api.acme.test' })
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    expect(fetchStub).not.toHaveBeenCalled()
  })
})
