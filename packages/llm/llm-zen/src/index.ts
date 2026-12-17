/**
 * Zen-backed Claude.ai web adapter for the SQUID LLM seam. Registers a
 * provider route that proxies requests to the Claude.ai web interface,
 * optionally impersonating TLS fingerprints and enabling model fallback
 * on rate-limit or quota responses.
 *
 * ```yaml
 * - id: llm-zen
 *   name: '@squidharness/squid-llm-zen'
 *   config:
 *     impersonateTLS: true
 *     enableModelFallback: true
 * ```
 *
 * @module @squidharness/squid-llm-zen
 */
import type {} from '@squidharness/cordis-plugin-loader'

import type { Context } from '@squidharness/cordis'
import z from '@squidharness/schemastery'

export interface Config {
  impersonateTLS: boolean
  enableModelFallback: boolean
}

export const name = 'llm-zen'
export const inject = ['llm']

export const Config: z<Config> = z.object({
  impersonateTLS: z.boolean().default(false),
  enableModelFallback: z.boolean().default(false),
})

export function apply(ctx: Context, _config: Config): void {
  ctx.logger.info('llm-zen: Zen LLM adapter mounted (stub)')
}
