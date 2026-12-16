/**
 * Provider response-header facts shared by HTTP adapters: the requested retry
 * delay and the provider request id that `LlmFailure` carries.
 *
 * @module @squidharness/squid-llm/provider-headers
 */

import { ProviderRequestId } from './brand.ts'
import type { LlmFailure } from './types.ts'

/** Inputs that {@link parseProviderHeaders} needs beside the headers. */
export interface ProviderHeaderOptions {
  /** Unix epoch milliseconds that an HTTP-date `retry-after` is measured from. */
  readonly now: number
  /** Provider-specific request-id header names read after `request-id` and `x-request-id`. */
  readonly requestIdHeaders?: readonly string[]
}

/** Request-id headers every provider family may send, in lookup order. */
const COMMON_REQUEST_ID_HEADERS = ['request-id', 'x-request-id'] as const

const DECIMAL = /^\d+(?:\.\d+)?$/u

/**
 * Read the retry delay and request id from one provider HTTP response.
 * @param headers - response headers of the failed or completed request.
 * @param options - the clock reading and the provider's extra request-id header names.
 * @returns `providerRetryAfterMs` from `retry-after-ms` (milliseconds), else from
 *   `retry-after` (delta-seconds or an HTTP-date relative to `options.now`), kept
 *   only when positive and finite; and `requestId`, the first non-empty value among
 *   `request-id`, `x-request-id`, and `options.requestIdHeaders`. Absent facts are
 *   omitted.
 */
export function parseProviderHeaders(
  headers: Headers,
  options: ProviderHeaderOptions,
): Pick<LlmFailure, 'providerRetryAfterMs' | 'requestId'> {
  const delay = retryAfterMs(headers, options.now)
  const id = [...COMMON_REQUEST_ID_HEADERS, ...options.requestIdHeaders ?? []]
    .map(name => headers.get(name))
    .find((value): value is string => value !== null && value.length > 0)
  return {
    ...delay === undefined ? {} : { providerRetryAfterMs: delay },
    ...id === undefined ? {} : { requestId: ProviderRequestId(id) },
  }
}

/** The first positive finite delay among `retry-after-ms` and `retry-after`. */
function retryAfterMs(headers: Headers, now: number): number | undefined {
  const milliseconds = headers.get('retry-after-ms')
  if (milliseconds !== null && DECIMAL.test(milliseconds)) {
    const delay = Number(milliseconds)
    if (positiveFinite(delay)) return delay
  }
  const value = headers.get('retry-after')
  if (value === null) return undefined
  const delay = DECIMAL.test(value) ? Number(value) * 1_000 : Date.parse(value) - now
  return positiveFinite(delay) ? delay : undefined
}

function positiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0
}
