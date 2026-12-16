import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@squidharness/cordis'
import LlmRuntime, { ProviderRequestId } from '@squidharness/squid-llm'
import { startMockLlmServer } from '@squidharness/squid-llm-mock-server'
import type { MockLlmBehavior, MockLlmServer } from '@squidharness/squid-llm-mock-server'
import * as LlmPiAi from '../src/index.ts'
import { assemble } from './assemble.ts'

const servers: MockLlmServer[] = []

afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(servers.splice(0).map(server => server.close()))
})

/** Run one Anthropic Messages request through the shipping plugin against the shared mock server. */
async function failOnce(behavior: MockLlmBehavior) {
  const server = await startMockLlmServer({ sequence: [behavior], retryAfterMs: 4_000, requestId: 'mock-req-7' })
  servers.push(server)
  vi.stubEnv('PI_LIMIT_FACTS_KEY', 'test-key')
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(LlmPiAi, {
    providers: {
      'limit-gateway': {
        apiKeyEnv: 'PI_LIMIT_FACTS_KEY',
        api: 'anthropic-messages',
        baseURL: server.baseURL,
        models: [{ id: 'mock-model', contextWindow: 8192, maxTokens: 256 }],
      },
    },
  })
  return assemble(ctx, { provider: 'limit-gateway', model: 'mock-model', messages: [] })
}

describe('pi-ai provider limit facts', () => {
  it('AC-4: a 429 with retry-after and x-request-id finishes RATE_LIMIT with status, delay, and request id', async () => {
    const result = await failOnce('rate_limit')

    expect(result.finish).toMatchObject({
      kind: 'error',
      failure: {
        code: 'RATE_LIMIT',
        status: 429,
        providerRetryAfterMs: 4_000,
        requestId: ProviderRequestId('mock-req-7'),
      },
    })
  })

  it('AC-4: a 429 whose body reports insufficient quota finishes QUOTA with the reported facts', async () => {
    const result = await failOnce('quota_exceeded')

    // The mock reports no retry-after for an exhausted quota, so no delay is recorded.
    expect(result.finish).toMatchObject({
      kind: 'error',
      failure: { code: 'QUOTA', status: 429, requestId: ProviderRequestId('mock-req-7') },
    })
    expect(result.finish.kind === 'error' ? result.finish.failure : undefined).not.toHaveProperty('providerRetryAfterMs')
  })
})
