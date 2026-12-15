/**
 * Shared fixtures for the provider health check: a runtime with scripted
 * adapters, the service under test, and a recording `fetch` stand-in, so no
 * test reaches the network.
 */
import { afterEach, vi } from 'vitest'
import { Context } from '@anotherharness/cordis'
import LlmRuntime, { LlmAdapter, LlmError } from '@anotherharness/ah-llm'
import type { GenerateOptions, LlmHealthRequest, LlmProviderInfo, StreamChunk } from '@anotherharness/ah-llm'
import ProviderHealthService from '../src/index.ts'
import type { ConfigInput } from '../src/index.ts'

/** What a scripted route's adapter answers to `healthRequest`. */
export type ScriptedHealth = LlmHealthRequest | undefined | 'missing-credential' | 'broken'

/** An adapter whose routes answer the scripted health requests and origins. */
export class ScriptedAdapter extends LlmAdapter {
  constructor(
    private readonly health: Readonly<Record<string, ScriptedHealth>>,
    private readonly origins: Readonly<Record<string, string>> = {},
  ) {
    super()
  }

  override healthRequest(provider: string): Promise<LlmHealthRequest | undefined> {
    const scripted = this.health[provider]
    if (scripted === 'missing-credential') return Promise.reject(new LlmError('no key', 'MISSING_CREDENTIAL'))
    if (scripted === 'broken') return Promise.reject(new Error('cannot build'))
    return Promise.resolve(scripted)
  }

  override endpointOrigin(provider: string): string | undefined {
    return this.origins[provider]
  }

  async * stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    throw new Error('a health check never streams')
  }
}

/** A listing request with a bearer key, as an OpenAI-compatible route builds it. */
export function listing(base: string, verifiesKey = true): LlmHealthRequest {
  return {
    url: `${base}/models`,
    headers: { authorization: 'Bearer fixture-key', 'user-agent': 'fixture-agent' },
    reads: 'model-listing',
    verifiesKey,
  }
}

/** One recorded `fetch` call. */
export interface RecordedRequest {
  readonly url: string
  readonly method: string | undefined
  readonly headers: Record<string, string>
  readonly body: unknown
  readonly signal: AbortSignal | undefined
}

/** Replace `fetch` with a recorder that answers through `reply`. */
export function stubFetch(reply: (url: string, init: RequestInit | undefined) => Promise<Response> | Response) {
  const requests: RecordedRequest[] = []
  const fetchStub = vi.fn((input: string | URL, init?: RequestInit) => {
    const url = String(input)
    requests.push({
      url,
      method: init?.method,
      headers: Object.fromEntries(new Headers(init?.headers)),
      body: init?.body,
      signal: init?.signal ?? undefined,
    })
    return Promise.resolve(reply(url, init))
  })
  vi.stubGlobal('fetch', fetchStub)
  return { requests, fetchStub }
}

/** A reply that never arrives until the request is aborted. */
export function hang(init: RequestInit | undefined): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => { reject(new DOMException('aborted', 'AbortError')) }, { once: true })
  })
}

const contexts: Context[] = []

afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

/**
 * Mount the runtime, one scripted adapter, and the service.
 * @param health - scripted health request per route, registered in this order.
 * @param config - service Config.
 * @param origins - scripted endpoint origin per route.
 * @returns the context, the service fiber, and the service.
 */
export async function mount(
  health: Readonly<Record<string, ScriptedHealth>>,
  config: ConfigInput = {},
  origins: Readonly<Record<string, string>> = {},
) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  const routes = Object.keys(health)
  if (routes.length > 0) ctx.llm.registerAdapter(routes, new ScriptedAdapter(health, origins))
  // The registry keeps only id and name until llm/0003 lands; the `combo` route
  // stands for its virtual route, which forwards to others.
  const listProviders = ctx.llm.listProviders.bind(ctx.llm)
  vi.spyOn(ctx.llm, 'listProviders').mockImplementation(() => listProviders().map((info): LlmProviderInfo => {
    const virtual = { ...info, virtual: true }
    return info.id === 'combo' ? virtual : info
  }))
  const fiber = await ctx.plugin(ProviderHealthService, config)
  return { ctx, fiber, service: ctx.providerHealth }
}
