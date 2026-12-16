import { Context } from '@squidharness/cordis'
import LlmRuntime from '@squidharness/squid-llm'
import * as LlmPiAi from '@squidharness/squid-llm-pi-ai'
import { describe, expect, it } from 'vitest'
import { liveConfig } from '../../../settings/settings/tests/live-config.ts'
import { catalogProvider } from '../src/catalog.ts'
import { resolveProfiles } from '../src/config.ts'

async function boot(config: LlmPiAi.Options): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await liveConfig(ctx, LlmPiAi, config)
  return ctx
}

describe('catalog display names (AC-15)', () => {
  it('AC-15 names a dormant catalog route by its catalog name, with its endpoint and protocol', async () => {
    const ctx = await boot({})
    const moonshot = ctx.llm.listConfigurableProviders().find(entry => entry.provider === 'moonshotai')
    expect(catalogProvider('moonshotai')?.name).toBe('Moonshot AI')
    expect(moonshot).toMatchObject({
      provider: 'moonshotai',
      displayName: 'Moonshot AI',
      baseURL: 'https://api.moonshot.ai/v1',
      declared: false,
    })
    expect(typeof moonshot?.api).toBe('string')
  })

  it('AC-15 keeps the catalog name once a profile is stored, and reports it from providerInfo', async () => {
    const ctx = await boot({ providers: { moonshotai: { apiKeyEnv: 'MOONSHOT_TEST_KEY' } } })
    expect(ctx.llm.listProviders()).toEqual([{ id: 'moonshotai', name: 'Moonshot AI' }])
    expect(ctx.llm.listConfigurableProviders().find(entry => entry.provider === 'moonshotai')?.displayName)
      .toBe('Moonshot AI')
  })

  it('AC-15 prefers a profile displayName over the catalog name', async () => {
    const ctx = await boot({ providers: { moonshotai: { apiKeyEnv: 'MOONSHOT_TEST_KEY', displayName: 'Kimi via Moonshot' } } })
    expect(ctx.llm.listProviders()).toEqual([{ id: 'moonshotai', name: 'Kimi via Moonshot' }])
    expect(resolveProfiles({ moonshotai: {} }).get('moonshotai')?.displayName).toBe('Moonshot AI')
  })

  it('AC-15 names a hand-declared route by its route key and reports its own endpoint', async () => {
    const ctx = await boot({ providers: { 'acme-gateway': {
      api: 'anthropic-messages',
      baseURL: 'https://gateway.example/anthropic',
      models: [{ id: 'm', contextWindow: 1, maxTokens: 1 }],
    } } })
    expect(ctx.llm.listConfigurableProviders().find(entry => entry.provider === 'acme-gateway')).toEqual({
      provider: 'acme-gateway',
      displayName: 'acme-gateway',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'acme-gateway'],
      declared: true,
      baseURL: 'https://gateway.example/anthropic',
      api: 'anthropic-messages',
    })
  })

  it('AC-15 omits the endpoint of a catalog route that ships none', async () => {
    const ctx = await boot({})
    const bedrock = ctx.llm.listConfigurableProviders().find(entry => entry.provider === 'amazon-bedrock')
    expect(bedrock?.displayName).toBe('Amazon Bedrock')
    expect(bedrock).not.toHaveProperty('baseURL')
  })
})
