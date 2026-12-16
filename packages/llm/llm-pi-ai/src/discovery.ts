/**
 * Answering "which models can this provider serve?" for the configuration
 * surface's "fetch available models" action.
 *
 * A route the installed pi-ai catalog ships is answered **from that catalog**,
 * with no network call at all: pi-ai's registry is the authoritative list for
 * its own providers, and it carries the capacities a listing endpoint would
 * not disclose. Only a route the catalog does not describe — a gateway, a
 * self-hosted server — is interrogated over the wire.
 *
 * Neither path is a catalog refresh. Nothing here is stored: the request
 * carries a draft the user is still editing, and the reply is candidate
 * metadata the surface offers for adoption. `cordis.patch.yml` remains the only
 * thing that decides what a route serves.
 *
 * OpenAI-compatible and Anthropic Messages protocols are interrogated through
 * their native model-listing endpoints, built and read by the `squid-llm` listing
 * helpers the provider health check shares. Discovery accepts the standard
 * `data` array and the enriched `models` map some compatible gateways expose.
 * Every other protocol reports that it cannot be interrogated so the surface
 * falls back to hand-entry rather than guessing its response fields.
 *
 * Each listed model's accepted input modalities come from {@link
 * listedInputModalities}: a listing that discloses them is believed, and a bare
 * listing falls to a curated vision-family match, so an image-capable gateway
 * model reaches the Models page with image input already offered.
 *
 * @module squid-llm-pi-ai/discovery
 */

import {
  INVALID_CREDENTIAL_CODE,
  LlmError,
  modelListingRequest,
  normalizeApiKey,
  readModelListing,
} from '@squidharness/squid-llm'
import type {
  LlmDiscoveredModel,
  LlmModelDiscoveryOperation,
  ModelListing,
  ModelListingEntry,
  ModelListingProtocol,
} from '@squidharness/squid-llm'
import { catalogModels } from './catalog.ts'
import { listedInputModalities } from './vision.ts'

/**
 * Protocols discovery interrogates. OpenAI protocols use bearer auth at
 * `GET {baseURL}/models`; Anthropic Messages uses `x-api-key` and
 * `anthropic-version` at its native `GET /v1/models`. Azure is absent despite
 * its OpenAI lineage — it authenticates with an `api-key` header and requires
 * an `api-version` query — and Codex authenticates through OAuth; guessing at
 * either would report an authentication failure as a provider with no models.
 * Google's listing names each model `models/<id>`, which is not the id a
 * request takes, so it is absent too; pi-ai's remaining protocols are absent
 * for the same reason as Azure.
 */
type DiscoverableProtocol = Extract<ModelListingProtocol, 'anthropic-messages' | 'openai-completions' | 'openai-responses'>

const LISTABLE_PROTOCOLS: ReadonlySet<string> = new Set<DiscoverableProtocol>([
  'anthropic-messages',
  'openai-completions',
  'openai-responses',
])

function isDiscoverable(api: string): api is DiscoverableProtocol {
  return LISTABLE_PROTOCOLS.has(api)
}

/**
 * Turn one listing into discovered models. Entries without a usable id are
 * skipped rather than failing the whole interrogation: a single malformed row
 * should not deny the user the rest of a working endpoint's catalog. Missing
 * names fall back to the adopted id so the Web form receives a complete
 * human-readable row.
 */
function discoveredModels(listing: ModelListing): LlmDiscoveredModel[] {
  return listing.entries.flatMap((entry: ModelListingEntry) => {
    if (entry.id === undefined) return []
    const name = entry.name ?? entry.id
    const inputModalities = listedInputModalities(entry.raw, entry.id, name)
    return [{
      id: entry.id,
      name,
      ...entry.contextWindow === undefined ? {} : { contextWindow: entry.contextWindow },
      ...entry.maxTokens === undefined ? {} : { maxTokens: entry.maxTokens },
      ...inputModalities === undefined ? {} : { inputModalities },
    }]
  })
}

/**
 * Accept one probe key, or refuse it before the header is built. Without this
 * the `fetch` below would throw a ByteString `TypeError` that this function's
 * catch reports as `could not reach <url>` — blaming the network for a local,
 * deterministic fault.
 * @param raw - the key typed into the form or read from storage.
 * @returns the trimmed, usable key.
 */
function usableProbeKey(raw: string): string {
  const checked = normalizeApiKey(raw)
  if (checked.ok) return checked.value
  throw new LlmError(
    checked.reason === 'empty'
      ? 'this provider\'s API key is blank; enter it on the Models page, or clear it to probe unauthenticated'
      : 'this provider\'s API key contains characters no HTTP header can carry; paste the raw key only',
    INVALID_CREDENTIAL_CODE,
  )
}

/** Host-owned profile inputs that a configuration draft deliberately omits. */
export interface StoredModelDiscoveryProfile {
  /** Deployment headers configured on the named route. */
  readonly headers: Readonly<Record<string, string>> | undefined
  /** Resolve the named route's credential only when the draft carries none. */
  readonly resolveApiKey: () => Promise<string | undefined>
}

/**
 * Interrogate one draft provider endpoint for the models it advertises.
 * @param request - the endpoint, protocol, and one-shot credential to use.
 * @param storedProfile - Host-owned headers and lazy credential resolution for
 *   the named route. It is read only on the path that reaches the network; the
 *   credential is resolved only when the draft carries none.
 * @returns the advertised models in endpoint order.
 * @throws LlmError when the protocol has no readable listing, the endpoint
 *   refuses or fails the request, or the reply is not a model listing.
 */
export async function discoverModels(
  request: LlmModelDiscoveryOperation,
  storedProfile?: () => StoredModelDiscoveryProfile | undefined,
): Promise<readonly LlmDiscoveredModel[]> {
  // A catalog route already has its answer, and a better one: the installed
  // entries carry context windows and output caps no listing endpoint reports.
  if (request.provider !== undefined) {
    const installed = catalogModels(request.provider)
    if (installed.size > 0) {
      return [...installed.values()].map(model => ({
        id: model.id,
        name: model.name,
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
        inputModalities: [...model.input],
      }))
    }
  }
  if (request.baseURL === undefined || request.baseURL.length === 0) {
    throw new LlmError(
      `pi-ai ships no catalog for provider "${request.provider ?? ''}", so its models can only come from its`
      + " endpoint; set a baseURL, or enter this provider's models by hand",
      'DISCOVERY_FAILED',
    )
  }
  // A draft that has not chosen a protocol yet is asked as OpenAI Chat
  // Completions: it is the shape a gateway is overwhelmingly likely to speak,
  // and the alternative — refusing until the field is filled — would withhold
  // the action from the case it exists for. The cost is a misdirected message
  // when the endpoint speaks something else (an Anthropic gateway answers 401,
  // which reads as a credential problem), and hand-entry remains the way out.
  const api = request.api ?? 'openai-completions'
  if (!isDiscoverable(api)) {
    throw new LlmError(
      `pi-ai protocol "${api}" has no model listing this build can read; enter this provider's models by hand`,
      'DISCOVERY_UNSUPPORTED',
    )
  }
  // A key typed into the form wins: it may replace the stored key that is
  // failing. The stored profile is asked past the catalog and protocol checks,
  // and its credential resolver remains lazy so a typed key cannot fail over a
  // stored credential it supersedes. A route may still authenticate through a
  // deployment-owned Authorization header when neither key exists.
  const stored = storedProfile?.()
  const supplied = request.apiKey ?? await stored?.resolveApiKey()
  const apiKey = supplied === undefined ? undefined : usableProbeKey(supplied)
  const listing = modelListingRequest({
    baseURL: request.baseURL,
    api,
    ...apiKey === undefined ? {} : { apiKey },
    headers: { ...stored?.headers, accept: 'application/json' },
  })
  const url = listing.url
  let response: Response
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: listing.headers,
      ...request.signal === undefined ? {} : { signal: request.signal },
    })
  } catch (error: unknown) {
    if (request.signal?.aborted) {
      throw new LlmError('model discovery aborted by caller', 'ABORTED', { cause: error })
    }
    throw new LlmError(`could not reach ${url}`, 'DISCOVERY_FAILED', { cause: error })
  }
  if (!response.ok) {
    throw new LlmError(
      `${url} answered ${response.status}${response.status === 401 || response.status === 403 ? '; check the API key' : ''}`,
      'DISCOVERY_FAILED',
      { status: response.status },
    )
  }
  let parsed: ModelListing
  try {
    parsed = await readModelListing(response, url)
  } catch (error: unknown) {
    // Cancellation during the body read rejects with the abort reason, which
    // may be any value; the caller gets the same coded failure it would have
    // for a cancellation before the request went out.
    if (request.signal?.aborted) {
      throw new LlmError('model discovery aborted by caller', 'ABORTED', { cause: error })
    }
    throw error
  }
  if (parsed.layout === 'models-array') {
    throw new LlmError(
      'the endpoint\'s model listing has neither a "data" array nor a "models" object; '
      + 'enter this provider\'s models by hand',
      'DISCOVERY_FAILED',
    )
  }
  return discoveredModels(parsed)
}
