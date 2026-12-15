/**
 * Unit and plugin tests for the SearXNG search provider. A fake HTTP server
 * stands in for SearXNG, so no real instance is needed. `AC-n` names refer to
 * specs/web/0002-searxng-response-handling.md.
 */
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@anotherharness/cordis'
import WebRuntime, { WebError } from '@anotherharness/ah-web'
import { TimeoutReason } from '@anotherharness/ah-timeout'
import * as searxngPlugin from '../src/index.ts'
import {
  SearXNGSearchProvider,
  SEARXNG_DEFAULT_USER_AGENT,
  SEARXNG_PROVIDER_ID,
  mapSearXNGResponse,
  mapSearXNGResult,
  type SearXNGSearchProviderOptions,
} from '../src/provider.ts'
import type { SearXNGResponse } from '../src/types.ts'

// ── fake SearXNG server ───────────────────────────────────────────────────────

let server: Server
let baseURL: string
/** How the fake server answers the next requests; each test may replace it. */
let respond: (res: ServerResponse) => void
const requests: { url: string | undefined; headers: IncomingHttpHeaders }[] = []

const fakeResponse: SearXNGResponse = {
  results: [
    { url: 'https://result1.com', title: 'Result 1', content: 'First result snippet.' },
    { url: 'https://result2.com', title: 'Result 2', content: 'Second result snippet.' },
    { url: 'https://nsnippet.com' },
  ],
  answers: [],
}

function sendJson(body: unknown): (res: ServerResponse) => void {
  return (res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
}

function providerOptions(overrides: Partial<SearXNGSearchProviderOptions> = {}): SearXNGSearchProviderOptions {
  return { baseURL, categories: 'general', language: 'all', userAgent: SEARXNG_DEFAULT_USER_AGENT, ...overrides }
}

/** Await a search that must reject with a `WebError`. */
async function webErrorOf(search: Promise<unknown>): Promise<WebError> {
  try {
    await search
  } catch (error: unknown) {
    if (error instanceof WebError) return error
    throw error
  }
  throw new Error('expected the search to reject')
}

beforeAll(async () => {
  server = createServer((req, res) => {
    requests.push({ url: req.url, headers: req.headers })
    respond(res)
  })
  const addr = await new Promise<AddressInfo>((resolve) => {
    server.listen(0, '127.0.0.1', () => { resolve(server.address() as AddressInfo) })
  })
  baseURL = `http://127.0.0.1:${String(addr.port)}`
})

beforeEach(() => {
  requests.length = 0
  respond = sendJson(fakeResponse)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

afterAll(async () => {
  // Tests that hold a request open leave its connection behind.
  server.closeAllConnections()
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
})

// ── mapSearXNGResult ──────────────────────────────────────────────────────────

describe('mapSearXNGResult', () => {
  it('maps a full result to a WebSearchSource', () => {
    expect(mapSearXNGResult({
      url: 'https://example.com',
      title: 'Example',
      content: 'A snippet.',
      publishedDate: '2024-01-15',
    })).toEqual({ url: 'https://example.com', title: 'Example', snippet: 'A snippet.', publishedAt: '2024-01-15' })
  })

  it('drops results with no content', () => {
    expect(mapSearXNGResult({ url: 'https://example.com' })).toBeUndefined()
    expect(mapSearXNGResult({ url: 'https://example.com', content: '   ' })).toBeUndefined()
  })

  it('omits title and publishedAt when absent', () => {
    const result = mapSearXNGResult({ url: 'https://example.com', content: 'snippet' })
    expect(result).toEqual({ url: 'https://example.com', snippet: 'snippet' })
  })

  it('AC-3: drops a result whose url is absent, null, or blank', () => {
    expect(mapSearXNGResult({ content: 'no url' })).toBeUndefined()
    expect(mapSearXNGResult({ url: null, content: 'null url' })).toBeUndefined()
    expect(mapSearXNGResult({ url: '  ', content: 'blank url' })).toBeUndefined()
  })

  it('AC-4: omits a null title and publishedDate', () => {
    expect(mapSearXNGResult({ url: 'https://example.com', title: null, content: 'snippet', publishedDate: null }))
      .toEqual({ url: 'https://example.com', snippet: 'snippet' })
  })
})

// ── mapSearXNGResponse ────────────────────────────────────────────────────────

describe('mapSearXNGResponse', () => {
  it('maps results, drops snippet-less entries, and respects maxResults', () => {
    const response: SearXNGResponse = {
      results: [
        { url: 'https://a.com', content: 'aaa' },
        { url: 'https://b.com' },             // no snippet → dropped
        { url: 'https://c.com', content: 'ccc' },
        { url: 'https://d.com', content: 'ddd' },
      ],
    }
    const result = mapSearXNGResponse(response, 2)
    expect(result.sources).toHaveLength(2)
    expect(result.sources[0]?.url).toBe('https://a.com')
    expect(result.sources[1]?.url).toBe('https://c.com')
    expect(result.truncated).toBe(true)
  })

  it('surfaces the first answer as content', () => {
    const result = mapSearXNGResponse({ results: [], answers: ['42 is the answer'] })
    expect(result.content).toBe('42 is the answer')
  })

  it('reports truncated false when results fit within maxResults', () => {
    const result = mapSearXNGResponse({ results: [{ url: 'https://a.com', content: 'x' }] }, 10)
    expect(result.truncated).toBe(false)
  })

  it('AC-4: skips non-string and blank answers before the first non-blank string', () => {
    const result = mapSearXNGResponse({ results: [], answers: [{ answer: 'object form' }, 42, '   ', 'The answer'] })
    expect(result.content).toBe('The answer')
  })
})

// ── SearXNGSearchProvider ─────────────────────────────────────────────────────

describe('SearXNGSearchProvider', () => {
  it('has the correct stable provider id', () => {
    expect(new SearXNGSearchProvider(providerOptions()).id).toBe(SEARXNG_PROVIDER_ID)
  })

  it('is available when baseURL is a valid URL', () => {
    expect(new SearXNGSearchProvider(providerOptions({ baseURL: 'http://127.0.0.1:8888' })).available()).toBe(true)
    expect(new SearXNGSearchProvider(providerOptions({ baseURL: 'not-a-url' })).available()).toBe(false)
  })
})

// ── HTTP integration against the fake server ──────────────────────────────────

describe('SearXNGSearchProvider HTTP', () => {
  it('sends the query, categories, language, and user-agent, and parses the response', async () => {
    const provider = new SearXNGSearchProvider(providerOptions({ categories: 'general,it', language: 'en', userAgent: 'custom-agent/1.0' }))
    const result = await provider.search({ query: 'hello world', maxResults: 2 })

    expect(requests[0]?.url).toContain('q=hello+world')
    expect(requests[0]?.url).toContain('format=json')
    expect(requests[0]?.url).toContain('categories=general%2Cit')
    expect(requests[0]?.url).toContain('language=en')
    expect(requests[0]?.headers['user-agent']).toBe('custom-agent/1.0')

    // 2 of 3 raw results have snippets; truncated to maxResults=2
    expect(result.sources).toHaveLength(2)
    expect(result.truncated).toBe(false) // only 2 valid results, maxResults=2
    expect(result.sources[0]?.url).toBe('https://result1.com')
    expect(result.sources[1]?.url).toBe('https://result2.com')
  })

  it.each([
    ['{}', {}, 'results: Invalid input: expected array, received undefined'],
    ['[]', [], 'body: Invalid input: expected object, received array'],
    ['null', null, 'body: Invalid input: expected object, received null'],
  ])('AC-1: fails with WEB_PROVIDER_ERROR for a %s body instead of returning no results', async (_label, body, detail) => {
    respond = sendJson(body)
    const error = await webErrorOf(new SearXNGSearchProvider(providerOptions()).search({ query: 'q' }))
    expect(error).toMatchObject({
      code: 'WEB_PROVIDER_ERROR',
      message: `SearXNG returned an unprocessable response: ${detail}`,
    })
  })

  it.each([
    [
      'a mistyped field',
      { results: [{ url: 'https://a.com', content: 'a' }, { url: 'https://b.com', content: 42 }] },
      'results.1.content: Invalid input: expected string, received number',
    ],
    [
      'an entry that is not an object',
      { results: ['https://a.com'] },
      'results.0: Invalid input: expected object, received string',
    ],
  ])('AC-2: fails with WEB_PROVIDER_ERROR naming the JSON path of %s', async (_label, body, detail) => {
    respond = sendJson(body)
    const error = await webErrorOf(new SearXNGSearchProvider(providerOptions()).search({ query: 'q' }))
    expect(error).toMatchObject({
      code: 'WEB_PROVIDER_ERROR',
      message: `SearXNG returned an unprocessable response: ${detail}`,
    })
  })

  it('AC-3: returns only sources with a non-blank URL', async () => {
    respond = sendJson({
      results: [
        { content: 'no url' },
        { url: null, content: 'null url' },
        { url: ' ', content: 'blank url' },
        { url: 'https://ok.com', content: 'kept' },
      ],
    })
    const result = await new SearXNGSearchProvider(providerOptions()).search({ query: 'q' })
    expect(result.sources).toEqual([{ url: 'https://ok.com', snippet: 'kept' }])
  })

  it('AC-4: accepts null fields, extra fields, and non-string answers', async () => {
    respond = sendJson({
      query: 'q',
      number_of_results: 1,
      results: [{
        url: 'https://a.com',
        title: null,
        content: 'snippet',
        publishedDate: null,
        engine: 'duckduckgo',
        score: 1.5,
      }],
      answers: [{ answer: 'object form', url: null }, 'The answer'],
      infoboxes: [],
      suggestions: ['q2'],
    })
    const result = await new SearXNGSearchProvider(providerOptions()).search({ query: 'q' })
    expect(result).toEqual({
      content: 'The answer',
      sources: [{ url: 'https://a.com', snippet: 'snippet' }],
      truncated: false,
    })
  })

  it('reports a body that is not JSON as an unprocessable response', async () => {
    respond = (res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<!DOCTYPE html><title>Not SearXNG</title>')
    }
    const error = await webErrorOf(new SearXNGSearchProvider(providerOptions()).search({ query: 'q' }))
    expect(error.code).toBe('WEB_PROVIDER_ERROR')
    expect(error.message).toMatch(/^SearXNG returned an unprocessable response: SyntaxError: /)
  })

  it('maps a non-2xx status to WEB_PROVIDER_ERROR naming the instance', async () => {
    respond = (res) => {
      res.writeHead(503)
      res.end('Service Unavailable')
    }
    const error = await webErrorOf(new SearXNGSearchProvider(providerOptions()).search({ query: 'q' }))
    expect(error).toMatchObject({
      code: 'WEB_PROVIDER_ERROR',
      message: `SearXNG returned HTTP 503 — check the instance at ${baseURL}`,
    })
  })

  it('AC-5: maps a plain abort to WEB_ABORTED', async () => {
    const controller = new AbortController()
    controller.abort()
    const error = await webErrorOf(new SearXNGSearchProvider(providerOptions()).search({ query: 'q' }, controller.signal))
    expect(error).toMatchObject({ code: 'WEB_ABORTED', message: 'SearXNG search aborted' })
  })

  it('AC-5: maps an AgentCancelCause abort before dispatch to WEB_ABORTED with that cause', async () => {
    // The plain object Agent.cancel() aborts with when the user stops a turn.
    const reason = { kind: 'user' } as const
    const controller = new AbortController()
    controller.abort(reason)
    const error = await webErrorOf(new SearXNGSearchProvider(providerOptions()).search({ query: 'q' }, controller.signal))
    expect(error).toMatchObject({ code: 'WEB_ABORTED', message: 'SearXNG search aborted' })
    expect(error.cause).toBe(reason)
    expect(requests).toHaveLength(0)
  })

  it('AC-5: maps a TimeoutReason abort while the request is in flight to WEB_ABORTED with that cause', async () => {
    const arrived = Promise.withResolvers<undefined>()
    respond = () => { arrived.resolve(undefined) } // hold the request without answering
    const controller = new AbortController()
    const search = new SearXNGSearchProvider(providerOptions()).search({ query: 'q' }, controller.signal)
    await arrived.promise
    const reason = new TimeoutReason('TOOL_TIMEOUT', 5)
    controller.abort(reason)
    const error = await webErrorOf(search)
    expect(error).toMatchObject({ code: 'WEB_ABORTED', message: 'SearXNG search aborted' })
    expect(error.cause).toBe(reason)
  })

  it('AC-6: maps a TimeoutReason abort during the body read to WEB_ABORTED with that cause', async () => {
    respond = (res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.write('{"results": [') // hold the rest of the body
    }
    const realFetch = globalThis.fetch
    const headersReceived = Promise.withResolvers<undefined>()
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const response = await realFetch(input, init)
      headersReceived.resolve(undefined)
      return response
    })
    const controller = new AbortController()
    const search = new SearXNGSearchProvider(providerOptions()).search({ query: 'q' }, controller.signal)
    await headersReceived.promise
    const reason = new TimeoutReason('TOOL_TIMEOUT', 5)
    controller.abort(reason)
    const error = await webErrorOf(search)
    expect(error).toMatchObject({ code: 'WEB_ABORTED', message: 'SearXNG search aborted' })
    expect(error.cause).toBe(reason)
  })

  it('AC-7: keeps WEB_PROVIDER_ERROR naming the base URL when the instance is unreachable', async () => {
    const provider = new SearXNGSearchProvider(providerOptions({ baseURL: 'http://127.0.0.1:1' }))
    const error = await webErrorOf(provider.search({ query: 'q' }, new AbortController().signal))
    expect(error.code).toBe('WEB_PROVIDER_ERROR')
    expect(error.message).toMatch(/^SearXNG request failed — is SearXNG running at http:\/\/127\.0\.0\.1:1\? Error: /)
  })
})

// ── plugin config and registration ────────────────────────────────────────────

describe('web-search-searxng plugin', () => {
  async function webContext(): Promise<Context> {
    const ctx = new Context()
    await ctx.plugin(WebRuntime, { searchProvider: SEARXNG_PROVIDER_ID })
    return ctx
  }

  it('AC-8: sends the generic user-agent when config sets none, and unregisters on dispose', async () => {
    const ctx = await webContext()
    const fiber = await ctx.plugin(searxngPlugin, { baseURL })
    await ctx.web.search({ query: 'q' })
    expect(requests[0]?.headers['user-agent']).toBe('Mozilla/5.0 (compatible)')
    await fiber.dispose()
    await expect(ctx.web.search({ query: 'q' }))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_PROVIDER_CONFIGURED_MISSING' }))
  })

  it('AC-8: sends the configured userAgent and threads every config field into the request', async () => {
    const ctx = await webContext()
    const fiber = await ctx.plugin(searxngPlugin, {
      baseURL,
      categories: 'it,science',
      language: 'de',
      numResults: 1,
      userAgent: 'custom-agent/1.0',
    })
    const result = await ctx.web.search({ query: 'q' })
    expect(requests[0]?.url).toBe('/search?q=q&format=json&categories=it%2Cscience&language=de')
    expect(requests[0]?.headers['user-agent']).toBe('custom-agent/1.0')
    expect(result.sources).toHaveLength(1)
    expect(result.truncated).toBe(true)
    await fiber.dispose()
  })

  it('AC-9: fails plugin load for a userAgent that is not a valid header value', async () => {
    const ctx = await webContext()
    await expect(ctx.plugin(searxngPlugin, { baseURL, userAgent: 'bad\nagent' }))
      .rejects.toThrow('web-search-searxng: userAgent is not a valid HTTP header value')
    await expect(ctx.web.search({ query: 'q' }))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_PROVIDER_CONFIGURED_MISSING' }))
  })

  it('falls back to the launch-environment variables when config omits them', async () => {
    vi.stubEnv('SEARXNG_BASE_URL', baseURL)
    vi.stubEnv('SEARXNG_CATEGORIES', 'news')
    vi.stubEnv('SEARXNG_LANGUAGE', 'fr')
    const ctx = await webContext()
    const fiber = await ctx.plugin(searxngPlugin, {})
    await ctx.web.search({ query: 'q' })
    expect(requests[0]?.url).toBe('/search?q=q&format=json&categories=news&language=fr')
    await fiber.dispose()
  })

  it.each([
    { label: 'unset', value: undefined },
    { label: 'empty', value: '' },
  ])('falls back to the built-in defaults without config, with $SEARXNG_BASE_URL $label', async ({ value }) => {
    vi.stubEnv('SEARXNG_BASE_URL', value)
    vi.stubEnv('SEARXNG_CATEGORIES', undefined)
    vi.stubEnv('SEARXNG_LANGUAGE', undefined)
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ results: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)
    const ctx = await webContext()
    const fiber = await ctx.plugin(searxngPlugin, {})
    await ctx.web.search({ query: 'q' })
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8888/search?q=q&format=json&categories=general&language=all',
      expect.objectContaining({ headers: { 'accept': 'application/json', 'user-agent': 'Mozilla/5.0 (compatible)' } }),
    )
    await fiber.dispose()
  })
})
