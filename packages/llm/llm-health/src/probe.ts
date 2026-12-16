/**
 * Send one health request and classify the reply. Only the classification
 * leaves this module: no header, URL, or body is returned or logged.
 *
 * @module @squidharness/squid-llm-health/probe
 */

import { parseProviderHeaders, parseModelListing, readJsonReply } from '@squidharness/squid-llm'
import type { LlmHealthRequest } from '@squidharness/squid-llm'
import type { ProviderCheckResult } from './types.ts'

/** Limits and clock of one probe. */
export interface ProbeOptions {
  /** Milliseconds from send until the body is read. */
  readonly timeoutMs: number
  /** Cancellation when no caller waits any longer. */
  readonly signal: AbortSignal
  /** Epoch milliseconds, for an HTTP-date `retry-after`. */
  readonly now: () => number
}

/**
 * Release a reply body that will not be read.
 * @param response - reply whose body is abandoned.
 */
export function discardBody(response: Response): void {
  void response.body?.cancel().catch((_error: unknown) => {
    // The reply is already classified; a cancel failure changes nothing.
  })
}

/** Whether a 2xx body reads as the kind of reply the request expects. */
async function readable(response: Response, request: LlmHealthRequest): Promise<{ modelCount?: number } | undefined> {
  let body: unknown
  try {
    body = await readJsonReply(response, request.url)
  } catch (_error: unknown) {
    // Too large, not JSON, cut off by the deadline, or failed mid-read: the
    // status is reported instead, and the reason stays unlogged.
    return undefined
  }
  if (request.reads === 'key-info') {
    return body !== null && typeof body === 'object' && !Array.isArray(body) ? {} : undefined
  }
  const listing = parseModelListing(body)
  return listing === undefined ? undefined : { modelCount: listing.entries.length }
}

/**
 * Send one health request as a `GET` without a body, and classify the outcome.
 * @param request - the adapter's request; it never leaves this function.
 * @param options - timeout, cancellation, and clock.
 * @returns the result kind for the reply, a timeout, or a failed connection.
 */
export async function probe(request: LlmHealthRequest, options: ProbeOptions): Promise<ProviderCheckResult> {
  const deadline = new AbortController()
  const timer = setTimeout(() => { deadline.abort() }, options.timeoutMs)
  const signal = AbortSignal.any([options.signal, deadline.signal])
  try {
    const sent = performance.now()
    let response: Response
    try {
      response = await fetch(request.url, { method: 'GET', headers: request.headers, signal, redirect: 'manual' })
    } catch (_error: unknown) {
      // DNS, refused connection, TLS, or the deadline; the cause is not reported.
      return { kind: 'unreachable', timedOut: deadline.signal.aborted }
    }
    const latencyMs = Math.max(0, Math.round(performance.now() - sent))
    const status = response.status
    if (status >= 200 && status < 300) {
      const read = await readable(response, request)
      if (deadline.signal.aborted) return { kind: 'unreachable', timedOut: true }
      if (read === undefined) return { kind: 'error', status }
      return { kind: 'ok', latencyMs, ...read, keyVerified: request.verifiesKey }
    }
    discardBody(response)
    if (status === 401 || status === 403) return { kind: 'auth', status }
    if (status === 429) {
      const { providerRetryAfterMs } = parseProviderHeaders(response.headers, { now: options.now() })
      return { kind: 'rate-limited', ...providerRetryAfterMs === undefined ? {} : { retryAfterMs: providerRetryAfterMs } }
    }
    if (status === 404 || status === 405) return { kind: 'unverifiable', status }
    return { kind: 'error', status }
  } finally {
    clearTimeout(timer)
  }
}
