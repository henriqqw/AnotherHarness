/**
 * SearXNG-backed `WebSearchProvider` plugin. Connects to a self-hosted SearXNG
 * instance and registers it on `ctx.web`. No API key required.
 *
 * Quick start:
 * ```yaml
 * - name: '@squidharness/squid-web'
 * - name: '@squidharness/squid-web-search-searxng'
 *   config:
 *     baseURL: http://127.0.0.1:8888   # default; omit if SearXNG runs there
 * ```
 *
 * Run SearXNG with Docker (once):
 * ```
 * docker compose -f docker/searxng.yml up -d
 * ```
 *
 * @module @squidharness/squid-web-search-searxng
 */

import type { Context } from '@squidharness/cordis'
import { launchEnvironmentOf } from '@squidharness/squid-launch-environment'
import z from '@squidharness/schemastery'
import type {} from '@squidharness/squid-web'
import {
  SearXNGSearchProvider,
  SEARXNG_DEFAULT_BASE_URL,
  SEARXNG_DEFAULT_CATEGORIES,
  SEARXNG_DEFAULT_LANGUAGE,
  SEARXNG_DEFAULT_USER_AGENT,
} from './provider.ts'

export {
  SEARXNG_DEFAULT_BASE_URL,
  SEARXNG_DEFAULT_CATEGORIES,
  SEARXNG_DEFAULT_LANGUAGE,
  SEARXNG_DEFAULT_USER_AGENT,
  SEARXNG_PROVIDER_ID,
  SearXNGSearchProvider,
} from './provider.ts'
export type { SearXNGSearchProviderOptions } from './provider.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-search-searxng'

/** The web seam this provider registers into. */
export const inject = ['web']

/** Plugin config (all optional — defaults work with the bundled docker-compose). */
export interface Config {
  /**
   * SearXNG instance base URL.
   * Falls back to `$SEARXNG_BASE_URL` env var, then `http://127.0.0.1:8888`.
   */
  baseURL?: string
  /**
   * Comma-separated SearXNG categories.
   * Falls back to `$SEARXNG_CATEGORIES` env var, then `general`.
   * Use `general,it,science` for broader technical coverage.
   */
  categories?: string
  /**
   * SearXNG language. Falls back to `$SEARXNG_LANGUAGE` env var, then `all`.
   * Example: `en`, `pt`, `all`.
   */
  language?: string
  /**
   * Default result count when a request carries no `maxResults`.
   * Omitted = no default (SearXNG returns however many engines produce).
   */
  numResults?: number
  /**
   * `user-agent` header sent on every search. Defaults to the generic
   * `Mozilla/5.0 (compatible)`, which names neither the product nor its
   * version; set it when a proxy or SearXNG limiter in front of the instance
   * filters on the header. A value that is not a valid HTTP header value
   * fails plugin load.
   */
  userAgent?: string
}

export const Config: z<Config> = z.object({
  baseURL: z.string(),
  categories: z.string(),
  language: z.string(),
  numResults: z.number().step(1).min(1),
  userAgent: z.string(),
})

/** Register the SearXNG search provider with `ctx.web`. */
export function apply(ctx: Context, config: Config): void {
  const env = launchEnvironmentOf(ctx)
  ctx.web.registerSearchProvider(new SearXNGSearchProvider({
    // An empty $SEARXNG_BASE_URL counts as unset, as the base bundle's mount gate treats it.
    baseURL: config.baseURL
      ?? (env.get('SEARXNG_BASE_URL')?.value || undefined)
      ?? SEARXNG_DEFAULT_BASE_URL,
    categories: config.categories
      ?? env.get('SEARXNG_CATEGORIES')?.value
      ?? SEARXNG_DEFAULT_CATEGORIES,
    language: config.language
      ?? env.get('SEARXNG_LANGUAGE')?.value
      ?? SEARXNG_DEFAULT_LANGUAGE,
    ...config.numResults !== undefined ? { numResults: config.numResults } : {},
    userAgent: validUserAgent(config.userAgent ?? SEARXNG_DEFAULT_USER_AGENT),
  }))
}

/**
 * Fail plugin load for a `userAgent` that `fetch` would reject on every search.
 * @param value - the configured or default `user-agent` value.
 * @returns `value` unchanged.
 */
function validUserAgent(value: string): string {
  try {
    new Headers().set('user-agent', value)
  } catch (error: unknown) {
    throw new Error('web-search-searxng: userAgent is not a valid HTTP header value', { cause: error })
  }
  return value
}
