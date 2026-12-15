/** The account route has no token-free check: the provider health check reports it as unverifiable. */
import { Context } from '@anotherharness/cordis'
import LlmRuntime from '@anotherharness/ah-llm'
import type { DeepSeekAccount } from '@anotherharness/ah-deepseek-account'
import { afterEach, expect, it } from 'vitest'
import * as Account from '../src/index.ts'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

it('AC-6 builds no health request for deepseek-account and names no endpoint origin', async () => {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  ctx.provide('deepseekAccount', { resolveToken: async (_baseURL: string): Promise<string | undefined> => 'fixture-account-token' } as DeepSeekAccount)
  await ctx.plugin(Account, {})

  expect(await ctx.llm.healthRequest('deepseek-account')).toBeUndefined()
  expect(ctx.llm.endpointOrigin('deepseek-account')).toBeUndefined()
})
