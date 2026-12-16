/** API-key authentication and credential-gated discovery for the official DeepSeek route. */
import type { Context } from '@anotherharness/cordis'
import { assertUsableApiKey, LlmError, modelListingRequest } from '@anotherharness/ah-llm'
import type {} from '@anotherharness/cordis-plugin-loader'
import { launchEnvironmentOf } from '@anotherharness/ah-launch-environment'
import { registerDeepSeekProvider, catalogModelInfo } from '@anotherharness/ah-llm-deepseek'
import { Config, plainOptions, resolveAdapterOptions } from './config.ts'
import type { ResolvedDeepSeekOptions } from './config.ts'

export { Config, plainOptions, resolveAdapterOptions } from './config.ts'
export type { Options, ResolvedDeepSeekOptions } from './config.ts'
export const name = 'llm-deepseek-api-key'
export const inject = ['llm']

const PROVIDER = 'deepseek-official'

export function apply(ctx: Context, config: Config): void {
  const options = () => resolveAdapterOptions(plainOptions(config), launchEnvironmentOf(ctx))
  options()
  const resolveApiKey = async (connection: ResolvedDeepSeekOptions): Promise<string> => {
    const ref = connection.apiKeyEnv
    const credentials = ctx.get('credentials')
    if (credentials !== undefined) {
      const hit = await credentials.resolve(ref)
      if (hit !== undefined) return assertUsableApiKey(hit.value, 'llm-deepseek', ref)
    } else {
      const ambient = launchEnvironmentOf(ctx).get(ref)
      if (ambient !== undefined && ambient.value.length > 0) return assertUsableApiKey(ambient.value, 'llm-deepseek', ref)
    }
    throw new LlmError(
      `llm-deepseek: no API key for provider route "${PROVIDER}"; store ${ref} through the credentials`
      + ` service (the web Models page writes it), or export ${ref} in the launching environment`,
      'MISSING_CREDENTIAL',
    )
  }
  ctx.llm.registerConfigurableProviders([
    { provider: PROVIDER, displayName: 'DeepSeek', settingsNs: ctx.fiber.entry?.options.id ?? name, settingsPath: [] },
  ])
  registerDeepSeekProvider(ctx, PROVIDER, {
    options, providerName: 'DeepSeek',
    resolveAuth: async connection => ({ headers: { 'x-api-key': await resolveApiKey(connection) } }),
    // The Messages surface under /anthropic documents no model listing, but the
    // endpoint's origin serves DeepSeek's OpenAI-style `GET /models`, which takes
    // the same key as bearer: the check costs no tokens and sends the key to the
    // origin that already receives it.
    healthRequest: async (connection) => {
      const listing = modelListingRequest({
        baseURL: new URL(connection.baseURL).origin,
        api: 'openai-completions',
        apiKey: await resolveApiKey(connection),
      })
      return { ...listing, reads: 'model-listing', verifiesKey: true }
    },
    discoverModels: async (provider) => {
      const connection = options()
      try { await resolveApiKey(connection) }
      catch (error) {
        if (error instanceof LlmError && error.code === 'MISSING_CREDENTIAL') return []
        throw error
      }
      return connection.models.map(model => catalogModelInfo(provider, model))
    },
  })
}
