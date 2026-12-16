/**
 * The provider health check's request seam on the adapter registry: the
 * default adapter has no check, a registered route delegates, an unregistered
 * one fails with NO_ADAPTER, and neither method is a Remote.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@squidharness/cordis'
import { remoteMethods } from '@squidharness/squid-typert-protocol'
import LlmRuntime, { LlmAdapter } from '@squidharness/squid-llm'
import type { GenerateOptions, LlmHealthRequest, StreamChunk } from '@squidharness/squid-llm'

class DefaultAdapter extends LlmAdapter {
  async * stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    throw new Error('not exercised')
  }
}

class CheckedAdapter extends DefaultAdapter {
  readonly request: LlmHealthRequest = {
    url: 'https://api.example/v1/models',
    headers: { authorization: 'Bearer fixture-key' },
    reads: 'model-listing',
    verifiesKey: true,
  }

  readonly signals: (AbortSignal | undefined)[] = []

  override healthRequest(_provider: string, signal?: AbortSignal): Promise<LlmHealthRequest | undefined> {
    this.signals.push(signal)
    return Promise.resolve(this.request)
  }

  override endpointOrigin(_provider: string): string | undefined {
    return 'https://api.example'
  }
}

const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

async function runtime(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  return ctx
}

describe('LlmRuntime.healthRequest', () => {
  it('AC-15 resolves undefined and names no origin for an adapter without a check', async () => {
    const ctx = await runtime()
    ctx.llm.registerAdapter(['plain'], new DefaultAdapter())

    await expect(ctx.llm.healthRequest('plain')).resolves.toBeUndefined()
    expect(ctx.llm.endpointOrigin('plain')).toBeUndefined()
  })

  it('AC-15 delegates to the route adapter with the caller signal and detaches the headers', async () => {
    const ctx = await runtime()
    const adapter = new CheckedAdapter()
    ctx.llm.registerAdapter(['checked'], adapter)
    const signal = new AbortController().signal

    const request = await ctx.llm.healthRequest('checked', signal)
    expect(request).toEqual(adapter.request)
    expect(adapter.signals).toEqual([signal])
    if (request === undefined) throw new Error('expected a health request')
    request.headers.authorization = 'changed'
    expect(adapter.request.headers.authorization).toBe('Bearer fixture-key')
    expect(ctx.llm.endpointOrigin('checked')).toBe('https://api.example')
  })

  it('AC-15 fails with NO_ADAPTER for a route that is not registered', async () => {
    const ctx = await runtime()

    await expect(ctx.llm.healthRequest('missing')).rejects.toMatchObject({ name: 'LlmError', code: 'NO_ADAPTER' })
    expect(() => ctx.llm.endpointOrigin('missing')).toThrow(expect.objectContaining({ code: 'NO_ADAPTER' }))
  })

  it('AC-15 keeps the credential-bearing seam off the Remote surface', async () => {
    const ctx = await runtime()
    const exported = remoteMethods(ctx.llm).map(marker => marker.exportName ?? marker.method)

    expect(exported).toContain('listProviders')
    expect(exported).not.toContain('healthRequest')
    expect(exported).not.toContain('endpointOrigin')
  })
})
