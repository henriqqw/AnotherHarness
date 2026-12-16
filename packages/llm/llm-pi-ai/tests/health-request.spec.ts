/**
 * The provider health check's request for pi-ai routes: the base URL and
 * protocol each route resolves to, the credential it sends, the routes that
 * have no token-free check, and OpenRouter's key endpoint. Building a request
 * sends nothing; the llm-health package owns the network side.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@squidharness/cordis'
import LlmRuntime, { attributionHeaders } from '@squidharness/squid-llm'
import * as LlmPiAi from '@squidharness/squid-llm-pi-ai'
import { catalogModels } from '../src/catalog.ts'
import { resolveProfiles } from '../src/config.ts'
import { routeEndpoint, routeHealthRequest } from '../src/health.ts'

const USER_AGENT = attributionHeaders()['user-agent']
const contexts: Context[] = []

afterEach(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

/** Mount the runtime and pi-ai with these routes, failing any request that reaches `fetch`. */
async function mount(providers: Record<string, LlmPiAi.PiAiProviderProfile>): Promise<Context> {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('building a health request must not send it'))))
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(LlmPiAi, { providers })
  return ctx
}

/** The one profile `resolveProfiles` builds for a route. */
function profileOf(provider: string, profile: LlmPiAi.PiAiProviderProfile = {}) {
  const resolved = resolveProfiles({ [provider]: profile }).get(provider)
  if (resolved === undefined) throw new Error(`no profile for ${provider}`)
  return resolved
}

describe('pi-ai health request', () => {
  it('AC-2 builds each listable protocol request from the profile, catalog, or model base URL', async () => {
    vi.stubEnv('HEALTH_KEY', 'fixture-key')
    const ctx = await mount({
      acme: { apiKeyEnv: 'HEALTH_KEY', api: 'openai-completions', baseURL: 'https://gateway.example/v1/', models: [{ id: 'm' }] },
      anthropic: { apiKeyEnv: 'HEALTH_KEY' },
      google: { apiKeyEnv: 'HEALTH_KEY' },
      mistral: { apiKeyEnv: 'HEALTH_KEY' },
      openai: { apiKeyEnv: 'HEALTH_KEY' },
      deepseek: { apiKeyEnv: 'HEALTH_KEY', baseURL: 'https://proxy.example/deepseek' },
      opencode: { apiKeyEnv: 'HEALTH_KEY' },
    })

    const bearer = { authorization: 'Bearer fixture-key', 'user-agent': USER_AGENT }
    expect(await ctx.llm.healthRequest('acme')).toEqual({
      url: 'https://gateway.example/v1/models', headers: bearer, reads: 'model-listing', verifiesKey: true,
    })
    expect(await ctx.llm.healthRequest('anthropic')).toEqual({
      url: 'https://api.anthropic.com/v1/models?limit=1000',
      headers: { 'anthropic-version': '2023-06-01', 'x-api-key': 'fixture-key', 'user-agent': USER_AGENT },
      reads: 'model-listing',
      verifiesKey: true,
    })
    expect(await ctx.llm.healthRequest('google')).toMatchObject({
      url: 'https://generativelanguage.googleapis.com/v1beta/models',
      headers: { 'x-goog-api-key': 'fixture-key', 'user-agent': USER_AGENT },
    })
    expect(await ctx.llm.healthRequest('mistral')).toMatchObject({ url: 'https://api.mistral.ai/v1/models', headers: bearer })
    expect(await ctx.llm.healthRequest('openai')).toMatchObject({ url: 'https://api.openai.com/v1/models', headers: bearer })
    expect(await ctx.llm.healthRequest('deepseek')).toMatchObject({ url: 'https://proxy.example/deepseek/models', headers: bearer })
    // A catalog provider without its own base URL is reached at its first model's.
    const [first] = catalogModels('opencode').values()
    expect((await ctx.llm.healthRequest('opencode'))?.url.startsWith(first?.baseUrl.replace(/\/+$/u, '') ?? 'missing')).toBe(true)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('AC-2 takes the protocol served at the chosen base, else the first model protocol', () => {
    const deepseek = profileOf('deepseek')
    const [model] = catalogModels('deepseek').values()
    if (model === undefined) throw new Error('the catalog ships deepseek models')
    expect(routeEndpoint(deepseek, [{ ...model, api: 'anthropic-messages', baseUrl: 'https://elsewhere.example' }]))
      .toEqual({ baseURL: 'https://api.deepseek.com', api: 'anthropic-messages', origin: 'https://api.deepseek.com' })
    expect(routeEndpoint(deepseek, [])).toBeUndefined()
    expect(routeEndpoint(profileOf('amazon-bedrock'), [])).toBeUndefined()
    expect(routeEndpoint(profileOf('acme', { api: 'openai-completions', baseURL: 'ftp://files.example/v1', models: [{ id: 'm' }] }), []))
      .toBeUndefined()
  })

  it('AC-5 refuses a named credential that is not set, and lists a keyless custom route without one', async () => {
    const ctx = await mount({
      acme: { apiKeyEnv: 'HEALTH_KEY_UNSET', api: 'openai-completions', baseURL: 'https://gateway.example/v1', models: [{ id: 'm' }] },
      local: { api: 'openai-completions', baseURL: 'http://127.0.0.1:11434/v1', models: [{ id: 'llama' }] },
    })

    await expect(ctx.llm.healthRequest('acme')).rejects.toMatchObject({ code: 'MISSING_CREDENTIAL' })
    expect(await ctx.llm.healthRequest('local')).toEqual({
      url: 'http://127.0.0.1:11434/v1/models',
      headers: { 'user-agent': USER_AGENT },
      reads: 'model-listing',
      verifiesKey: false,
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('AC-6 has no check for Bedrock, Vertex, Azure, Codex OAuth, pi-messages, templated URLs, or ambient auth', async () => {
    vi.stubEnv('HEALTH_KEY', 'fixture-key')
    const ctx = await mount({
      'amazon-bedrock': { apiKeyEnv: 'HEALTH_KEY' },
      'google-vertex': { apiKeyEnv: 'HEALTH_KEY' },
      'azure-openai-responses': { apiKeyEnv: 'HEALTH_KEY' },
      'openai-codex': { apiKeyEnv: 'HEALTH_KEY' },
      radius: { apiKeyEnv: 'HEALTH_KEY' },
      'cloudflare-workers-ai': { apiKeyEnv: 'HEALTH_KEY' },
      tenant: { apiKeyEnv: 'HEALTH_KEY', api: 'openai-completions', baseURL: 'https://{tenant}.gateway.example/v1', models: [{ id: 'm' }] },
      // Signed in through pi-ai or the ambient environment: nothing the check resolves.
      openai: {},
    })

    for (const provider of ctx.llm.listProviders().map(info => info.id)) {
      expect(await ctx.llm.healthRequest(provider), provider).toBeUndefined()
    }
    expect(ctx.llm.listProviders()).toHaveLength(8)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('AC-8 checks an OpenRouter origin at its key endpoint with bearer', async () => {
    vi.stubEnv('HEALTH_KEY', 'fixture-key')
    const ctx = await mount({
      openrouter: { apiKeyEnv: 'HEALTH_KEY' },
      'router-proxy': { apiKeyEnv: 'HEALTH_KEY', api: 'openai-completions', baseURL: 'https://openrouter.ai/api/v1', models: [{ id: 'm' }] },
    })

    for (const provider of ['openrouter', 'router-proxy']) {
      expect(await ctx.llm.healthRequest(provider)).toEqual({
        url: 'https://openrouter.ai/api/v1/key',
        headers: { authorization: 'Bearer fixture-key', 'user-agent': USER_AGENT },
        reads: 'key-info',
        verifiesKey: true,
      })
    }
    expect(routeHealthRequest({ baseURL: 'https://openrouter.ai/api', api: 'anthropic-messages', origin: 'https://openrouter.ai' }, undefined))
      .toEqual({ url: 'https://openrouter.ai/api/v1/key', headers: { 'user-agent': USER_AGENT }, reads: 'key-info', verifiesKey: false })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('names the origin a route requests reach', async () => {
    const ctx = await mount({
      acme: { api: 'openai-completions', baseURL: 'https://gateway.example:8443/openai/v1', models: [{ id: 'm' }] },
      tenant: { api: 'openai-completions', baseURL: 'https://{tenant}.gateway.example/v1', models: [{ id: 'm' }] },
      anthropic: {},
    })

    expect(ctx.llm.endpointOrigin('acme')).toBe('https://gateway.example:8443')
    expect(ctx.llm.endpointOrigin('anthropic')).toBe('https://api.anthropic.com')
    expect(ctx.llm.endpointOrigin('tenant')).toBeUndefined()
  })
})
