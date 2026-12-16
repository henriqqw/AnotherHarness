/** The provider health check's request for the official DeepSeek route: `{origin}/models` with bearer auth. */
import { Context } from '@anotherharness/cordis'
import LlmRuntime, { attributionHeaders } from '@anotherharness/ah-llm'
import { afterEach, expect, it, vi } from 'vitest'
import * as ApiKey from '../src/index.ts'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  vi.unstubAllEnvs()
})

async function mount(config: ApiKey.Options = {}): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(ApiKey, config)
  return ctx
}

it('AC-7 checks the default endpoint at https://api.deepseek.com/models with bearer', async () => {
  vi.stubEnv('DEEPSEEK_API_KEY', 'fixture-api-key')
  const ctx = await mount()

  expect(await ctx.llm.healthRequest('deepseek-official')).toEqual({
    url: 'https://api.deepseek.com/models',
    headers: { authorization: 'Bearer fixture-api-key', ...attributionHeaders() },
    reads: 'model-listing',
    verifiesKey: true,
  })
})

it('AC-7 checks a configured or environment endpoint at its origin, never at /anthropic/v1/models', async () => {
  vi.stubEnv('DEEPSEEK_API_KEY', 'fixture-api-key')
  const configured = await mount({ baseURL: 'https://example.test/anthropic' })
  const request = await configured.llm.healthRequest('deepseek-official')
  expect(request?.url).toBe('https://example.test/models')
  expect(request?.url).not.toContain('/anthropic/v1/models')

  vi.stubEnv('DEEPSEEK_BASE_URL', 'https://internal.example:8443/anthropic')
  const environment = await mount()
  expect((await environment.llm.healthRequest('deepseek-official'))?.url).toBe('https://internal.example:8443/models')
})

it('AC-5 refuses a missing key with MISSING_CREDENTIAL before building a request', async () => {
  vi.stubEnv('DEEPSEEK_API_KEY', '')
  const ctx = await mount()

  await expect(ctx.llm.healthRequest('deepseek-official')).rejects.toMatchObject({ code: 'MISSING_CREDENTIAL' })
})
