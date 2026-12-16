import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StreamChunk } from '@squidharness/squid-llm'
import type { Api, AssistantMessageEventStream, Model, SimpleStreamOptions } from '@earendil-works/pi-ai'
import { AssistantMessageEventStream as EventStream } from '@earendil-works/pi-ai/utils/event-stream'
import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all'

const streamSimple = vi.hoisted(() => vi.fn())

// Every collection the adapter builds records what reaches its `streamSimple`;
// a test that sets `stub` answers without the provider's own transport.
const collection = vi.hoisted(() => ({
  calls: [] as { api: string; options: SimpleStreamOptions | undefined }[],
  stub: undefined as ((model: Model<Api>) => AssistantMessageEventStream) | undefined,
}))

vi.mock('../src/models.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/models.ts')>()
  return {
    ...actual,
    createModels: (...args: Parameters<typeof actual.createModels>) => {
      const models = actual.createModels(...args)
      const original = models.streamSimple.bind(models)
      models.streamSimple = (model, context, options) => {
        collection.calls.push({ api: model.api, options })
        return collection.stub?.(model) ?? original(model, context, options)
      }
      return models
    },
  }
})

// A hand-declared route is built by `createProvider` over the protocol table in
// `src/provider.ts`, so the table's lazy api module is the SDK boundary this
// test can observe. A catalog route dispatches through pi-ai's own provider and
// would not see this mock.
vi.mock('@earendil-works/pi-ai/api/openai-completions.lazy', () => ({
  openAICompletionsApi: () => ({ stream: streamSimple, streamSimple }),
}))

import { PiAiAdapter } from '../src/adapter.ts'
import { resolveProfiles } from '../src/config.ts'
import { OBSERVED_FETCH_APIS } from '../src/response-facts.ts'
import { memoryAuth } from './auth-double.ts'

afterEach(() => {
  streamSimple.mockReset()
  collection.calls.splice(0)
  collection.stub = undefined
})

/** A hand-declared OpenAI-compatible route with one fully described model. */
function gatewayAdapter(): PiAiAdapter {
  return new PiAiAdapter({
    profiles: () => resolveProfiles({
      'local-gateway': {
        api: 'openai-completions',
        baseURL: 'http://127.0.0.1:9/v1',
        models: [{ id: 'local-model', contextWindow: 8192, maxTokens: 1024 }],
      },
    }),
    resolveApiKey: () => Promise.resolve('test-key'),
    auth: memoryAuth(),
  })
}

async function drain(adapter: PiAiAdapter): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of adapter.stream({
    provider: 'local-gateway',
    model: 'local-model',
    messages: [],
  })) chunks.push(chunk)
  return chunks
}

describe('pi-ai SDK retry boundary', () => {
  it('pins one SDK attempt even when the installed provider currently defaults to zero retries', async () => {
    streamSimple.mockImplementation(() => { throw new Error('mock SDK boundary') })

    const chunks = await drain(gatewayAdapter())

    expect(streamSimple).toHaveBeenCalledOnce()
    expect(streamSimple.mock.calls[0]?.[2]).toMatchObject({ maxRetries: 0, apiKey: 'test-key' })
    // pi-ai reports a setup failure as a terminal in-stream error rather than
    // throwing, which the converter turns into the harness error finish.
    expect(chunks.at(-1)).toMatchObject({
      type: 'finish',
      reason: { kind: 'error', failure: { message: 'mock SDK boundary' } },
    })
  })

  it('dispatches a hand-declared route to the endpoint and model its configuration describes', async () => {
    streamSimple.mockImplementation(() => { throw new Error('mock SDK boundary') })

    await drain(gatewayAdapter())

    expect(streamSimple.mock.calls[0]?.[0]).toMatchObject({
      id: 'local-model',
      provider: 'local-gateway',
      api: 'openai-completions',
      baseUrl: 'http://127.0.0.1:9/v1',
      contextWindow: 8192,
      maxTokens: 1024,
    })
  })
})

describe('pi-ai observing fetch allowlist', () => {
  it('AC-5: passes a per-request fetch only to an allowlisted API', async () => {
    streamSimple.mockImplementation(() => { throw new Error('mock SDK boundary') })
    const adapter = gatewayAdapter()

    await drain(adapter)
    await drain(adapter)

    const [first, second] = collection.calls
    expect(first?.api).toBe('openai-completions')
    expect(first?.options?.fetch).toBeTypeOf('function')
    expect(second?.options?.fetch).toBeTypeOf('function')
    expect(second?.options?.fetch).not.toBe(first?.options?.fetch)
  })

  it.each([
    ['google', 'google-generative-ai'],
    ['google-vertex', 'google-vertex'],
    ['amazon-bedrock', 'bedrock-converse-stream'],
  ])('AC-5: gives the %s route (%s) no fetch and maps its failure as before', async (provider, api) => {
    const [catalogModel] = getBuiltinModels(provider as Parameters<typeof getBuiltinModels>[0])
    if (catalogModel === undefined) throw new Error(`the installed catalog ships no ${provider} model`)
    collection.stub = (model) => {
      const events = new EventStream()
      events.push({
        type: 'error',
        reason: 'error',
        error: {
          role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id,
          usage: {
            input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'error', errorMessage: 'HTTP 429: rate limit', timestamp: 0,
        },
      })
      events.end()
      return events
    }
    const adapter = new PiAiAdapter({
      profiles: () => resolveProfiles({ [provider]: {} }),
      resolveApiKey: () => Promise.resolve('test-key'),
      auth: memoryAuth(),
    })

    const chunks: StreamChunk[] = []
    for await (const chunk of adapter.stream({ provider, model: catalogModel.id, messages: [] })) chunks.push(chunk)

    expect(collection.calls.map(call => call.api)).toEqual([api])
    expect(collection.calls[0]?.options).not.toHaveProperty('fetch')
    expect(chunks.at(-1)).toEqual({
      type: 'finish',
      reason: { kind: 'error', failure: { message: 'HTTP 429: rate limit', code: 'RATE_LIMIT' } },
    })
  })

  it('AC-5: leaves an API outside the allowlist unobserved', () => {
    for (const api of ['google-generative-ai', 'google-vertex', 'bedrock-converse-stream', 'quantum-telepathy']) {
      expect(OBSERVED_FETCH_APIS.has(api)).toBe(false)
    }
  })
})
