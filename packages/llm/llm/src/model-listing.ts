/**
 * Provider model-listing requests and replies, shared by model discovery and
 * the provider health check: the listing URL rules, the bounded read, and the
 * listing parser live here once, so both callers ask an endpoint the same way
 * and read its answer the same way.
 *
 * @module @squidharness/squid-llm/model-listing
 */

import { attributionHeaders } from './attribution.ts'
import { LlmError } from './index.ts'

/** Wire protocols whose model listing {@link modelListingRequest} builds. */
export type ModelListingProtocol =
  | 'anthropic-messages'
  | 'google-generative-ai'
  | 'mistral-conversations'
  | 'openai-completions'
  | 'openai-responses'

const MODEL_LISTING_PROTOCOLS: ReadonlySet<string> = new Set<ModelListingProtocol>([
  'anthropic-messages',
  'google-generative-ai',
  'mistral-conversations',
  'openai-completions',
  'openai-responses',
])

/** Stable API version required by Anthropic's model-listing endpoint. */
const ANTHROPIC_VERSION = '2023-06-01'

/** Largest model-list page accepted by Anthropic's public endpoint; a listing reads one page and does not follow `has_more`. */
const ANTHROPIC_MODEL_LIMIT = 1000

/**
 * Largest reply {@link readJsonReply} reads, in bytes. The endpoint is
 * whatever URL the user configured, so the ceiling holds on the bytes actually
 * read rather than on the length the server claims; a truncated listing is not
 * parseable, so overflow rejects instead of truncating.
 */
export const MODEL_LISTING_MAX_BYTES = 4 * 1024 * 1024

/** `LlmError` code for a reply that is larger than the ceiling, not JSON, or not a model listing. */
export const UNREADABLE_REPLY_CODE = 'UNREADABLE_REPLY'

/** Inputs of one model-listing request. */
export interface ModelListingRequestOptions {
  /** Endpoint base, joined as a prefix rather than resolved as a URL. */
  readonly baseURL: string
  /** Wire protocol the endpoint speaks. */
  readonly api: ModelListingProtocol
  /** Credential sent in the protocol's own header; omission sends the listing without one. */
  readonly apiKey?: string
  /** Headers sent first; the protocol, credential, and attribution headers replace any of the same name. */
  readonly headers?: Readonly<Record<string, string>>
}

/** One model-listing request, ready for `fetch` as a `GET` without a body. */
export interface ModelListingRequest {
  /** Absolute listing URL. */
  readonly url: string
  /** Lowercase header names; the credential is among them when one was given. */
  readonly headers: Record<string, string>
}

/**
 * Whether {@link modelListingRequest} can build a listing for a protocol.
 * @param api - wire protocol name.
 * @returns true for a protocol with a model listing this build reads.
 */
export function isModelListingProtocol(api: string): api is ModelListingProtocol {
  return MODEL_LISTING_PROTOCOLS.has(api)
}

/** Merge header layers in order, case-insensitively; a later layer wins. */
function mergeHeaders(...layers: readonly Readonly<Record<string, string>>[]): Record<string, string> {
  const merged = new Map<string, string>()
  for (const layer of layers) {
    for (const [name, value] of Object.entries(layer)) merged.set(name.toLowerCase(), value)
  }
  return Object.fromEntries(merged)
}

/**
 * Build the model-listing request for one endpoint. The base is a prefix, so a
 * deployment path such as `https://gateway.example/openai/v1` keeps its
 * segments. OpenAI protocols and Google list at `{base}/models`, and Mistral at
 * `{base}/v1/models`. Anthropic lists at `{root}/v1/models`, where the root is
 * the base without trailing slashes and without one trailing `/v1` segment:
 * gateway documentation publishes both spellings of the same root. Only the
 * listing URL normalizes that segment; model requests receive the configured
 * base unchanged.
 * @param options - endpoint, protocol, credential, and headers sent first.
 * @returns the URL and the merged headers, ending with the attribution `user-agent`.
 */
export function modelListingRequest(options: ModelListingRequestOptions): ModelListingRequest {
  const base = options.baseURL.replace(/\/+$/u, '')
  const key = options.apiKey
  let url: string
  let protocolHeaders: Record<string, string>
  switch (options.api) {
    case 'anthropic-messages': {
      const root = base.endsWith('/v1') ? base.slice(0, -3) : base
      url = `${root}/v1/models?limit=${String(ANTHROPIC_MODEL_LIMIT)}`
      protocolHeaders = { 'anthropic-version': ANTHROPIC_VERSION, ...key === undefined ? {} : { 'x-api-key': key } }
      break
    }
    case 'google-generative-ai':
      url = `${base}/models`
      protocolHeaders = key === undefined ? {} : { 'x-goog-api-key': key }
      break
    case 'mistral-conversations':
      url = `${base}/v1/models`
      protocolHeaders = key === undefined ? {} : { authorization: `Bearer ${key}` }
      break
    case 'openai-completions':
    case 'openai-responses':
      url = `${base}/models`
      protocolHeaders = key === undefined ? {} : { authorization: `Bearer ${key}` }
      break
  }
  return { url, headers: mergeHeaders(options.headers ?? {}, protocolHeaders, attributionHeaders()) }
}

/**
 * Read a reply body up to a byte ceiling. A declared length is checked first,
 * so an honest server is turned away without transferring anything; the
 * accumulated total enforces the bound, because a server that under-declares
 * or streams says nothing up front.
 * @param response - reply whose body has not been read.
 * @param maxBytes - largest body accepted.
 * @returns the body, or `undefined` when it holds more than `maxBytes`.
 */
export async function readBoundedBody(response: Response, maxBytes: number): Promise<Uint8Array | undefined> {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN)
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel()
    return undefined
  }
  if (response.body === null) return new Uint8Array(0)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) return undefined
      chunks.push(value)
    }
  } finally {
    /* v8 ignore next 4 -- cancel() after a completed or abandoned read settles without rejecting; unobserved best-effort cleanup. */
    await reader.cancel().catch(() => {
      // Cancel after a drained read, or after this function walked away from
      // an oversized one, is cleanup; the reply is already decided either way.
    })
  }
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

/**
 * Read a reply body as JSON, at most {@link MODEL_LISTING_MAX_BYTES}.
 * @param response - reply whose body has not been read.
 * @param url - the requested URL, named in failure messages.
 * @returns the parsed JSON value.
 * @throws LlmError `UNREADABLE_REPLY` for a larger body or one that is not JSON;
 *   a failed body read, such as a cancelled one, rejects with its own reason.
 */
export async function readJsonReply(response: Response, url: string): Promise<unknown> {
  const body = await readBoundedBody(response, MODEL_LISTING_MAX_BYTES)
  if (body === undefined) {
    throw new LlmError(`${url} answered with more than ${MODEL_LISTING_MAX_BYTES} bytes`, UNREADABLE_REPLY_CODE)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(body))
  } catch (error: unknown) {
    throw new LlmError(`${url} did not answer with JSON`, UNREADABLE_REPLY_CODE, { cause: error })
  }
  return parsed
}

/** One object-valued entry of a model listing. */
export interface ModelListingEntry {
  /** Endpoint-facing id: the map key, else a non-empty string `id`. */
  readonly id?: string
  /** Display name from `name`, `display_name`, or `displayName`. */
  readonly name?: string
  /** Positive integer context capacity, when the entry discloses one. */
  readonly contextWindow?: number
  /** Positive integer output cap, when the entry discloses one. */
  readonly maxTokens?: number
  /** The entry as listed, for fields only one adapter reads. */
  readonly raw: Readonly<Record<string, unknown>>
}

/** One parsed model-listing reply. */
export interface ModelListing {
  /**
   * The reply's layout: the standard `data` array, a `models` array (Google's
   * listing), or the enriched `models` map some gateways expose.
   */
  readonly layout: 'data' | 'models-array' | 'models-map'
  /** Object-valued entries in listing order; primitive, null, and array entries are skipped. */
  readonly entries: readonly ModelListingEntry[]
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** The first positive integer among the candidates. */
function capacity(...candidates: readonly unknown[]): number | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate > 0) return candidate
  }
  return undefined
}

/** The first non-empty string among the candidates. */
function label(...candidates: readonly unknown[]): string | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0) return candidate
  }
  return undefined
}

/** Read the shared fields of one listed entry; `key` is its map key, when listed in a map. */
function listingEntry(raw: Readonly<Record<string, unknown>>, key?: string): ModelListingEntry {
  const limit = isRecord(raw.limit) ? raw.limit : undefined
  const topProvider = isRecord(raw.top_provider) ? raw.top_provider : undefined
  const id = label(key, raw.id)
  const name = label(raw.name, raw.display_name, raw.displayName)
  const contextWindow = capacity(raw.contextWindow, raw.context_window, raw.context_length, raw.max_input_tokens, limit?.context)
  const maxTokens = capacity(
    raw.maxOutputTokens,
    raw.max_output_tokens,
    raw.maxTokens,
    raw.max_tokens,
    limit?.output,
    topProvider?.max_completion_tokens,
  )
  return {
    ...id === undefined ? {} : { id },
    ...name === undefined ? {} : { name },
    ...contextWindow === undefined ? {} : { contextWindow },
    ...maxTokens === undefined ? {} : { maxTokens },
    raw,
  }
}

/** The object-valued rows of one listed array. */
function arrayEntries(rows: readonly unknown[]): ModelListingEntry[] {
  return rows.filter(isRecord).map(raw => listingEntry(raw))
}

/**
 * Read one parsed reply as a model listing. The standard `data` array takes
 * precedence; otherwise `models` is read as an array, or as an enriched map
 * whose property keys are the endpoint-facing ids. A map entry's nested `id` is
 * only a fallback for an empty key, because gateways may put a canonical model
 * identity there instead of the alias they accept on requests. Only
 * object-valued entries are models; primitive map properties may be directory
 * metadata rather than model records.
 * @param body - the parsed reply.
 * @returns the listing, or `undefined` when the reply is not a model listing.
 */
export function parseModelListing(body: unknown): ModelListing | undefined {
  if (!isRecord(body)) return undefined
  const { data, models } = body
  if (Array.isArray(data)) return { layout: 'data', entries: arrayEntries(data) }
  if (Array.isArray(models)) return { layout: 'models-array', entries: arrayEntries(models) }
  if (!isRecord(models)) return undefined
  const entries = Object.entries(models).flatMap(([key, raw]) => isRecord(raw) ? [listingEntry(raw, key)] : [])
  return { layout: 'models-map', entries }
}

/**
 * Read one 2xx model-listing reply: at most {@link MODEL_LISTING_MAX_BYTES} of
 * JSON in one of the layouts {@link parseModelListing} reads.
 * @param response - reply whose body has not been read.
 * @param url - the listing URL, named in failure messages.
 * @returns the parsed listing.
 * @throws LlmError `UNREADABLE_REPLY` for a larger body, one that is not JSON,
 *   or one that is not a model listing; a failed body read rejects with its own reason.
 */
export async function readModelListing(response: Response, url: string): Promise<ModelListing> {
  const listing = parseModelListing(await readJsonReply(response, url))
  if (listing === undefined) throw new LlmError(`${url} did not answer with a model listing`, UNREADABLE_REPLY_CODE)
  return listing
}
