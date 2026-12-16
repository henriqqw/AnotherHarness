/**
 * The model-listing helpers that model discovery and the provider health check
 * share: listing URL and header rules per protocol, the bounded read, and the
 * listing parser.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  attributionHeaders,
  isModelListingProtocol,
  LlmError,
  MODEL_LISTING_MAX_BYTES,
  modelListingRequest,
  parseModelListing,
  readBoundedBody,
  readJsonReply,
  readModelListing,
  UNREADABLE_REPLY_CODE,
} from '../src/index.ts'

const USER_AGENT = attributionHeaders()['user-agent']

/** A reply whose body arrives as the given chunks and records its cancellation. */
function streamedReply(chunks: readonly string[], headers: Record<string, string> = {}) {
  const cancel = vi.fn()
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
    cancel,
  })
  return { response: new Response(body, { headers }), cancel }
}

describe('modelListingRequest', () => {
  it('lists OpenAI protocols at {base}/models with a bearer credential', () => {
    for (const api of ['openai-completions', 'openai-responses'] as const) {
      expect(modelListingRequest({ baseURL: 'https://gateway.example/openai/v1//', api, apiKey: 'sk-fixture' })).toEqual({
        url: 'https://gateway.example/openai/v1/models',
        headers: { authorization: 'Bearer sk-fixture', 'user-agent': USER_AGENT },
      })
    }
  })

  it('lists Anthropic at {root}/v1/models with x-api-key and the API version, whichever root spelling', () => {
    for (const baseURL of ['https://api.example', 'https://api.example/v1', 'https://api.example/v1/']) {
      expect(modelListingRequest({ baseURL, api: 'anthropic-messages', apiKey: 'fixture-key' })).toEqual({
        url: 'https://api.example/v1/models?limit=1000',
        headers: { 'anthropic-version': '2023-06-01', 'x-api-key': 'fixture-key', 'user-agent': USER_AGENT },
      })
    }
  })

  it('lists Google at {base}/models with x-goog-api-key and Mistral at {base}/v1/models with bearer', () => {
    expect(modelListingRequest({ baseURL: 'https://ai.example/v1beta', api: 'google-generative-ai', apiKey: 'g-key' }))
      .toEqual({ url: 'https://ai.example/v1beta/models', headers: { 'x-goog-api-key': 'g-key', 'user-agent': USER_AGENT } })
    expect(modelListingRequest({ baseURL: 'https://mistral.example', api: 'mistral-conversations', apiKey: 'm-key' }))
      .toEqual({ url: 'https://mistral.example/v1/models', headers: { authorization: 'Bearer m-key', 'user-agent': USER_AGENT } })
  })

  it('sends no credential header when no key is given', () => {
    for (const api of ['anthropic-messages', 'google-generative-ai', 'mistral-conversations', 'openai-completions'] as const) {
      const { headers } = modelListingRequest({ baseURL: 'https://api.example', api })
      expect(Object.keys(headers).filter(name => name !== 'anthropic-version')).toEqual(['user-agent'])
    }
  })

  it('sends caller headers first, and lets the protocol, credential, and attribution headers replace them', () => {
    const { headers } = modelListingRequest({
      baseURL: 'https://api.example',
      api: 'openai-completions',
      apiKey: 'sk-fixture',
      headers: { Accept: 'text/plain', accept: 'application/json', Authorization: 'Basic stale', 'User-Agent': 'spoofed', 'X-Deployment': 'a' },
    })
    expect(headers).toEqual({
      accept: 'application/json',
      authorization: 'Bearer sk-fixture',
      'user-agent': USER_AGENT,
      'x-deployment': 'a',
    })
  })

  it('names exactly the protocols it can list', () => {
    expect(['anthropic-messages', 'google-generative-ai', 'mistral-conversations', 'openai-completions', 'openai-responses']
      .every(isModelListingProtocol)).toBe(true)
    expect(['azure-openai-responses', 'bedrock-converse-stream', 'google-vertex', 'openai-codex-responses', 'pi-messages']
      .some(isModelListingProtocol)).toBe(false)
  })
})

describe('readBoundedBody', () => {
  it('reads a body up to the ceiling and an absent body as empty', async () => {
    const { response } = streamedReply(['ab', 'cd'])
    expect(new TextDecoder().decode(await readBoundedBody(response, 4))).toBe('abcd')
    expect(await readBoundedBody(new Response(null), 4)).toEqual(new Uint8Array(0))
  })

  it('refuses a declared length over the ceiling without reading the body', async () => {
    const { response, cancel } = streamedReply(['abcdef'], { 'content-length': '6' })
    expect(await readBoundedBody(response, 4)).toBeUndefined()
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('refuses a streamed body that outgrows the ceiling', async () => {
    const { response } = streamedReply(['abc', 'def'])
    expect(await readBoundedBody(response, 4)).toBeUndefined()
  })
})

describe('readJsonReply and readModelListing', () => {
  it('parses a JSON reply and names the URL when the reply is not JSON or too large', async () => {
    expect(await readJsonReply(new Response('{"ok":true}'), 'https://api.example/key')).toEqual({ ok: true })
    await expect(readJsonReply(new Response('<html>'), 'https://api.example/key')).rejects.toMatchObject({
      name: 'LlmError',
      code: UNREADABLE_REPLY_CODE,
      message: 'https://api.example/key did not answer with JSON',
    })
    const oversized = new Response(new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)) },
    }))
    const failure: unknown = await readJsonReply(oversized, 'https://api.example/models').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(LlmError)
    expect(failure).toMatchObject({
      code: UNREADABLE_REPLY_CODE,
      message: `https://api.example/models answered with more than ${MODEL_LISTING_MAX_BYTES} bytes`,
    })
  })

  it('reads a model listing and refuses JSON that is not one', async () => {
    expect(await readModelListing(new Response('{"data":[{"id":"m"}]}'), 'https://api.example/models'))
      .toEqual({ layout: 'data', entries: [{ id: 'm', raw: { id: 'm' } }] })
    await expect(readModelListing(new Response('{"object":"list"}'), 'https://api.example/models')).rejects.toMatchObject({
      code: UNREADABLE_REPLY_CODE,
      message: 'https://api.example/models did not answer with a model listing',
    })
  })
})

describe('parseModelListing', () => {
  it('reads the data array, keeping object rows with their shared fields', () => {
    const listing = parseModelListing({
      data: [
        { id: 'plain' },
        null,
        'primitive',
        [{ id: 'nested-array' }],
        { name: 'no id' },
        { id: '', display_name: 'Empty id' },
        { id: 'named', displayName: 'Named', context_length: 128000, max_output_tokens: 4096 },
        { id: 'limits', limit: { context: 200000, output: 8192 } },
        { id: 'top', context_window: 0, max_input_tokens: 64000, top_provider: { max_completion_tokens: 1000 } },
        { id: 'camel', contextWindow: 1.5, maxTokens: 2048, maxOutputTokens: 'many', max_tokens: 9 },
      ],
    })
    expect(listing?.layout).toBe('data')
    expect(listing?.entries.map(({ raw: _raw, ...entry }) => entry)).toEqual([
      { id: 'plain' },
      { name: 'no id' },
      { name: 'Empty id' },
      { id: 'named', name: 'Named', contextWindow: 128000, maxTokens: 4096 },
      { id: 'limits', contextWindow: 200000, maxTokens: 8192 },
      { id: 'top', contextWindow: 64000, maxTokens: 1000 },
      { id: 'camel', maxTokens: 2048 },
    ])
  })

  it('prefers the data array, then reads a models array or a models map keyed by endpoint id', () => {
    expect(parseModelListing({ data: [{ id: 'd' }], models: [{ id: 'm' }] })?.entries.map(entry => entry.id)).toEqual(['d'])
    const google = parseModelListing({ models: [{ name: 'models/gemini-pro' }, { name: 'models/gemini-flash' }] })
    expect(google?.layout).toBe('models-array')
    expect(google?.entries).toHaveLength(2)
    const map = parseModelListing({ models: { alias: { id: 'canonical', name: 'Alias' }, '': { id: 'fallback' }, count: 2 } })
    expect(map?.layout).toBe('models-map')
    expect(map?.entries.map(entry => [entry.id, entry.name])).toEqual([['alias', 'Alias'], ['fallback', undefined]])
  })

  it('reads anything else as not a listing', () => {
    for (const body of [null, 'text', [], { data: {} }, { models: 'none' }, { models: null }, {}]) {
      expect(parseModelListing(body)).toBeUndefined()
    }
  })
})
