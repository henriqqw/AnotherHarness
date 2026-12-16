import { describe, expect, it } from 'vitest'
import { Context } from '@anotherharness/cordis'
import LlmRuntime from '@anotherharness/ah-llm'
import * as LlmPiAi from '@anotherharness/ah-llm-pi-ai'
import { catalogDisplayName, catalogProvider } from '../src/catalog.ts'
import { resolveProfiles } from '../src/config.ts'

async function harness(config: LlmPiAi.Options): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(LlmPiAi, config)
  return ctx
}

describe('catalog display names', () => {
  it('AC-15: declares a catalog route under the catalog name, such as "Moonshot AI"', async () => {
    const name = catalogProvider('moonshotai')?.name
    expect(name).toBe('Moonshot AI')
    const ctx = await harness({})
    expect(ctx.llm.listConfigurableProviders().find(entry => entry.provider === 'moonshotai')?.displayName).toBe(name)
  })

  it('AC-15: a profile without displayName reports the catalog name from providerInfo and the directory', async () => {
    const ctx = await harness({ providers: { moonshotai: { apiKeyEnv: 'MOONSHOTAI_API_KEY' } } })
    expect(ctx.llm.listProviders().find(entry => entry.id === 'moonshotai')?.name).toBe('Moonshot AI')
    expect(ctx.llm.listConfigurableProviders().find(entry => entry.provider === 'moonshotai')?.displayName)
      .toBe('Moonshot AI')
  })

  it('AC-15: a profile displayName wins over the catalog name', () => {
    const resolved = resolveProfiles({ moonshotai: { displayName: 'My Kimi' } }, 'deferred')
    expect(resolved.get('moonshotai')?.displayName).toBe('My Kimi')
  })

  it('AC-15: a route pi-ai does not ship keeps its key', () => {
    expect(catalogDisplayName('acme-gateway')).toBe('acme-gateway')
  })
})

describe('directory endpoints', () => {
  it('AC-14: a catalog route reports its catalog base URL and protocol, so Add provider can fill them in', async () => {
    const ctx = await harness({})
    const entry = ctx.llm.listConfigurableProviders().find(candidate => candidate.provider === 'anthropic')
    expect(entry?.baseURL).toBe(catalogProvider('anthropic')?.baseUrl)
    expect(entry?.api).toBe('anthropic-messages')
  })

  it('AC-14: a declared route reports its profile base URL and protocol', async () => {
    const ctx = await harness({
      providers: {
        'acme-gateway': {
          baseURL: 'https://gateway.example.test/v1',
          api: 'openai-completions',
          models: [{ id: 'acme-1', contextWindow: 8192, maxTokens: 1024 }],
        },
      },
    })
    const entry = ctx.llm.listConfigurableProviders().find(candidate => candidate.provider === 'acme-gateway')
    expect(entry).toMatchObject({ baseURL: 'https://gateway.example.test/v1', api: 'openai-completions', declared: true })
  })

  it('AC-14: a catalog route whose catalog leaves the endpoint empty reports none', async () => {
    const ctx = await harness({})
    const entry = ctx.llm.listConfigurableProviders().find(candidate => candidate.provider === 'azure-openai-responses')
    expect(entry).toBeDefined()
    expect(entry).not.toHaveProperty('baseURL')
  })
})
