/**
 * The provider health check's one token-free request for a pi-ai route, and
 * the endpoint origin a site-icon fetch reads.
 *
 * The request goes to the endpoint the route's model requests reach, with the
 * credential they would send, so a check sends the key nowhere new. Protocols
 * whose listing needs a signature, an OAuth session, or a query this adapter
 * cannot build (Bedrock, Vertex, Azure, Codex, pi-messages) have no check, and
 * neither does a URL that still holds a `{…}` template pi-ai fills from the
 * environment at request time.
 *
 * @module squid-llm-pi-ai/health
 */

import type { Api, Model } from '@earendil-works/pi-ai'
import { attributionHeaders, isModelListingProtocol, modelListingRequest } from '@squidharness/squid-llm'
import type { LlmHealthRequest } from '@squidharness/squid-llm'
import { catalogProvider } from './catalog.ts'
import type { ResolvedPiAiProviderProfile } from './config.ts'

/**
 * Origin whose model listing answers without a key. Its documented key
 * endpoint rejects an invalid key, so the check reads that instead.
 */
const OPENROUTER_ORIGIN = 'https://openrouter.ai'

/** A route's endpoint as its model requests reach it. */
export interface RouteEndpoint {
  /** Endpoint base, a prefix of every request URL. */
  readonly baseURL: string
  /** Wire protocol of the route's requests at that base. */
  readonly api: string
  /** The base URL's `http(s)://host[:port]` origin. */
  readonly origin: string
}

/** Compare two bases without their trailing slashes. */
function sameBase(left: string, right: string): boolean {
  return left.replace(/\/+$/u, '') === right.replace(/\/+$/u, '')
}

/** The `http(s)` origin of a URL, or `undefined` for another scheme or an unparseable one. */
function httpOrigin(baseURL: string): string | undefined {
  if (!URL.canParse(baseURL)) return undefined
  const url = new URL(baseURL)
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : undefined
}

/**
 * Locate the endpoint of one route. The base URL is the profile's `baseURL`,
 * else the installed catalog provider's, else the first model's. The protocol
 * is the profile's `api`, else that of the first model served at that base,
 * else the first model's.
 * @param profile - the route's resolved profile.
 * @param models - the route's models in the current snapshot.
 * @returns the endpoint, or `undefined` when the route has no single `http(s)`
 *   base or its base still holds a `{…}` template.
 */
export function routeEndpoint(
  profile: ResolvedPiAiProviderProfile,
  models: readonly Model<Api>[],
): RouteEndpoint | undefined {
  const first = models[0]
  const baseURL = profile.baseURL ?? catalogProvider(profile.provider)?.baseUrl ?? first?.baseUrl
  if (baseURL === undefined || /\{[^{}]*\}/u.test(baseURL)) return undefined
  const origin = httpOrigin(baseURL)
  const api = profile.api ?? models.find(model => sameBase(model.baseUrl, baseURL))?.api ?? first?.api
  if (origin === undefined || api === undefined) return undefined
  return { baseURL, api, origin }
}

/**
 * Build the health request for one route endpoint. OpenRouter's origin is
 * checked at its key endpoint, because its listing answers without a key;
 * every other origin is checked through the protocol's model listing.
 * @param endpoint - where the route's requests go.
 * @param apiKey - the credential its model requests send, or `undefined` for none.
 * @returns the request, or `undefined` for a protocol without a token-free check.
 */
export function routeHealthRequest(endpoint: RouteEndpoint, apiKey: string | undefined): LlmHealthRequest | undefined {
  const verifiesKey = apiKey !== undefined
  if (endpoint.origin === OPENROUTER_ORIGIN) {
    return {
      url: `${OPENROUTER_ORIGIN}/api/v1/key`,
      headers: { ...apiKey === undefined ? {} : { authorization: `Bearer ${apiKey}` }, ...attributionHeaders() },
      reads: 'key-info',
      verifiesKey,
    }
  }
  if (!isModelListingProtocol(endpoint.api)) return undefined
  const listing = modelListingRequest({ baseURL: endpoint.baseURL, api: endpoint.api, ...apiKey === undefined ? {} : { apiKey } })
  return { url: listing.url, headers: listing.headers, reads: 'model-listing', verifiesKey }
}
