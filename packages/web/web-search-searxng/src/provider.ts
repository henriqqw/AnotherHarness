/**
 * `SearXNGSearchProvider`: a `WebSearchProvider` backed by a self-hosted SearXNG
 * instance (`GET /search?format=json`). No API key required — just a running
 * SearXNG server on the configured base URL (default: `http://127.0.0.1:8888`).
 *
 * SearXNG aggregates dozens of engines (Google, Bing, DuckDuckGo, GitHub,
 * arXiv, Wikipedia…) in parallel and deduplicates results by URL.
 *
 * @module @squidharness/squid-web-search-searxng/provider
 */

import { z } from 'zod'
import { WebError } from '@squidharness/squid-web'
import type {
  WebSearchProvider,
  WebSearchRequest,
  WebSearchResult,
  WebSearchSource,
} from '@squidharness/squid-web'
import type { SearXNGResponse, SearXNGResult } from './types.ts'

/** Stable provider id registered on `ctx.web`. */
export const SEARXNG_PROVIDER_ID = 'searxng'

/** Default SearXNG instance URL (matches the docker-compose in this repo). */
export const SEARXNG_DEFAULT_BASE_URL = 'http://127.0.0.1:8888'

/**
 * SearXNG categories requested when neither the `categories` config field nor
 * `$SEARXNG_CATEGORIES` sets them; every search sends the deployment's
 * categories. `general` covers most engines.
 */
export const SEARXNG_DEFAULT_CATEGORIES = 'general'

/** SearXNG language setting — `all` returns results in any language. */
export const SEARXNG_DEFAULT_LANGUAGE = 'all'

/** Default `user-agent`: a generic agent that names neither the product nor its version. */
export const SEARXNG_DEFAULT_USER_AGENT = 'Mozilla/5.0 (compatible)'

/** Resolved provider options (the plugin's `apply` supplies defaults). */
export interface SearXNGSearchProviderOptions {
  /** SearXNG base URL. Trailing slash is stripped before appending `/search`. */
  baseURL: string
  /** Comma-separated SearXNG categories, e.g. `general,it,science`. */
  categories: string
  /** SearXNG language code or `all`. */
  language: string
  /** Default result count when a request carries no `maxResults`. */
  numResults?: number
  /** `user-agent` header sent on every request. */
  userAgent: string
}

/** One read field of a result: a string, `null`, or absent. */
const optionalText = z.string().nullish()

/**
 * JSON validation for a SearXNG search body, limited to the fields the mapping
 * reads; other fields are discarded. `answers` entries stay unchecked because
 * only the non-blank strings among them are read.
 */
const searxngResponse: z.ZodType<SearXNGResponse> = z.object({
  results: z.array(z.object({
    url: optionalText,
    title: optionalText,
    content: optionalText,
    publishedDate: optionalText,
  })),
  answers: z.array(z.unknown()).optional(),
})

/**
 * Map one SearXNG result to a normalized source, or `undefined` when it carries
 * no non-blank URL or snippet (`content`). Such results are dropped: a source
 * needs a URL, and a snippet-less one adds no text to the model context.
 *
 * @param result - one validated entry of SearXNG's `results[]`.
 * @returns the source with trimmed fields, or `undefined` for a dropped result.
 */
export function mapSearXNGResult(result: SearXNGResult): WebSearchSource | undefined {
  const url = result.url?.trim()
  const snippet = result.content?.trim()
  if (!url || !snippet) return undefined
  const title = result.title?.trim()
  const publishedAt = result.publishedDate?.trim()
  return {
    url,
    ...title ? { title } : {},
    snippet,
    ...publishedAt ? { publishedAt } : {},
  }
}

/**
 * Map a validated SearXNG body to a normalized `WebSearchResult`. Drops results
 * without a URL or snippet, respects the requested `maxResults` bound, and
 * surfaces the first non-blank string answer as `content`.
 *
 * @param response - the validated SearXNG body.
 * @param maxResults - upper bound on returned sources; omitted keeps them all.
 * @returns the normalized result; `truncated` reports whether the bound cut sources.
 */
export function mapSearXNGResponse(response: SearXNGResponse, maxResults?: number): WebSearchResult {
  const sources = response.results
    .map(mapSearXNGResult)
    .filter((s): s is WebSearchSource => s !== undefined)
  const capped = maxResults !== undefined && sources.length > maxResults
    ? sources.slice(0, maxResults)
    : sources
  // A direct answer (e.g. from an infobox engine) surfaces as the result content.
  const firstAnswer = response.answers?.find((a): a is string => typeof a === 'string' && a.trim().length > 0)
  return {
    ...firstAnswer !== undefined ? { content: firstAnswer } : {},
    sources: capped,
    truncated: maxResults !== undefined && sources.length > maxResults,
  }
}

/** SearXNG search provider — requires no API key, only a running local instance. */
export class SearXNGSearchProvider implements WebSearchProvider {
  readonly id = SEARXNG_PROVIDER_ID

  constructor(private readonly options: SearXNGSearchProviderOptions) {}

  available(): boolean {
    return URL.canParse(this.options.baseURL)
  }

  async search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
    const base = this.options.baseURL.replace(/\/$/, '')
    const params = new URLSearchParams({
      q: request.query,
      format: 'json',
      categories: this.options.categories,
      language: this.options.language,
    })
    // SearXNG does not have a results-count param; we post-filter client-side.
    const url = `${base}/search?${params.toString()}`

    let response: Response
    try {
      response = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'accept': 'application/json',
          'user-agent': this.options.userAgent,
        },
        ...signal !== undefined ? { signal } : {},
      })
    } catch (error: unknown) {
      const cancelled = cancellationOf(signal)
      if (cancelled !== undefined) throw cancelled
      throw new WebError(
        `SearXNG request failed — is SearXNG running at ${base}? Error: ${String(error)}`,
        'WEB_PROVIDER_ERROR',
        { cause: error },
      )
    }

    if (!response.ok) {
      throw new WebError(
        `SearXNG returned HTTP ${String(response.status)} — check the instance at ${base}`,
        'WEB_PROVIDER_ERROR',
      )
    }

    let body: unknown
    try {
      body = await response.json()
    } catch (error: unknown) {
      const cancelled = cancellationOf(signal)
      if (cancelled !== undefined) throw cancelled
      throw new WebError(
        `SearXNG returned an unprocessable response: ${String(error)}`,
        'WEB_PROVIDER_ERROR',
        { cause: error },
      )
    }

    const parsed = searxngResponse.safeParse(body)
    if (!parsed.success) {
      throw new WebError(
        `SearXNG returned an unprocessable response: ${firstIssue(parsed.error)}`,
        'WEB_PROVIDER_ERROR',
        { cause: parsed.error },
      )
    }
    return mapSearXNGResponse(parsed.data, request.maxResults ?? this.options.numResults)
  }
}

/**
 * Describe the first JSON validation issue as `<path>: <message>`, where `body`
 * names the top level. One issue keeps the message short when many entries fail.
 */
function firstIssue(error: z.ZodError): string {
  return error.issues
    .slice(0, 1)
    .map(issue => `${issue.path.length > 0 ? issue.path.join('.') : 'body'}: ${issue.message}`)
    .join('')
}

/**
 * Classify a rejection from the request or its body read as a cancellation.
 * `fetch` and the body read reject with the signal's own reason, which is a
 * `DOMException` named `AbortError` only when the signal was aborted without a
 * reason: `Agent.cancel()` passes an `AgentCancelCause`, and the tool-call
 * timeout policy passes an `squid-timeout` `TimeoutReason`. The signal's state
 * therefore decides, not the rejection's type: any rejection while the signal is
 * aborted is a cancellation, and any other stays a provider failure.
 *
 * @param signal - the caller's cancellation signal, when one was passed.
 * @returns the provider's `WEB_ABORTED` error, `SearXNG search aborted`, whose
 *   `cause` is the signal's reason; `undefined` when no signal was passed or it
 *   is not aborted.
 */
function cancellationOf(signal: AbortSignal | undefined): WebError | undefined {
  if (signal?.aborted !== true) return undefined
  return new WebError('SearXNG search aborted', 'WEB_ABORTED', { cause: signal.reason })
}
