import { describe, expect, it } from 'vitest'
import { modelListingRequest } from '@squidharness/squid-llm'
import type { LlmHealthRequest, ModelListingProtocol } from '@squidharness/squid-llm'
import { mount, stubFetch } from './harness.ts'
import type { ScriptedHealth } from './harness.ts'

const PROTOCOLS: readonly ModelListingProtocol[] = [
  'anthropic-messages', 'google-generative-ai', 'mistral-conversations', 'openai-completions', 'openai-responses',
]

function listingRoute(api: ModelListingProtocol, verifiesKey: boolean): LlmHealthRequest {
  const request = modelListingRequest({ baseURL: `https://${api}.example.test/v1`, api, apiKey: 'fixture-key' })
  return { ...request, reads: 'model-listing', verifiesKey }
}

describe('token spend', () => {
  it('AC-9 sends only bodiless GETs to listing or key paths, never to a generation path', async () => {
    const routes: Record<string, ScriptedHealth> = {
      ...Object.fromEntries(PROTOCOLS.map(api => [api, listingRoute(api, true)])),
      keyless: listingRoute('openai-completions', false),
      openrouter: { url: 'https://openrouter.ai/api/v1/key', headers: {}, reads: 'key-info', verifiesKey: true },
      missing: 'missing-credential',
      bedrock: undefined,
    }
    const { requests } = stubFetch(url => url.endsWith('/key') ? Response.json({ data: {} }) : Response.json({ data: [] }))
    const { service } = await mount(routes)
    const checks = await service.checkAll({}, new AbortController().signal)
    expect(checks).toHaveLength(Object.keys(routes).length)
    expect(requests).toHaveLength(PROTOCOLS.length + 2)
    for (const request of requests) {
      expect(request.method).toBe('GET')
      expect(request.body).toBeUndefined()
      const { pathname } = new URL(request.url)
      expect(pathname).toMatch(/\/(?:models|key)$/u)
      expect(pathname).not.toMatch(/completions|messages|chat|generate|responses/u)
    }
  })
})
