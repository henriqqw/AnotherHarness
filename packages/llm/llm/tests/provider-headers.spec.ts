import { describe, expect, it } from 'vitest'
import { parseProviderHeaders, ProviderRequestId } from '../src/index.ts'

const NOW = 1_800_000_000_000

describe('parseProviderHeaders', () => {
  it('AC-4: reads retry-after delta-seconds and x-request-id', () => {
    expect(parseProviderHeaders(new Headers({ 'retry-after': '7', 'x-request-id': 'req-1' }), { now: NOW }))
      .toEqual({ providerRetryAfterMs: 7_000, requestId: ProviderRequestId('req-1') })
  })

  it('AC-4: reads fractional seconds and an HTTP-date relative to the supplied clock', () => {
    expect(parseProviderHeaders(new Headers({ 'retry-after': '1.5' }), { now: NOW }))
      .toEqual({ providerRetryAfterMs: 1_500 })
    expect(parseProviderHeaders(new Headers({ 'retry-after': new Date(NOW + 90_000).toUTCString() }), { now: NOW }))
      .toEqual({ providerRetryAfterMs: 90_000 })
  })

  it('AC-4: prefers retry-after-ms and falls back to retry-after when it is unusable', () => {
    expect(parseProviderHeaders(new Headers({ 'retry-after-ms': '250', 'retry-after': '9' }), { now: NOW }))
      .toEqual({ providerRetryAfterMs: 250 })
    for (const milliseconds of ['0', 'soon', '-5']) {
      expect(parseProviderHeaders(new Headers({ 'retry-after-ms': milliseconds, 'retry-after': '3' }), { now: NOW }))
        .toEqual({ providerRetryAfterMs: 3_000 })
    }
  })

  it('AC-4: keeps only a positive finite delay', () => {
    for (const value of ['0', '9'.repeat(400), 'not-a-date', new Date(NOW - 1_000).toUTCString(), '-2']) {
      expect(parseProviderHeaders(new Headers({ 'retry-after': value }), { now: NOW })).toEqual({})
    }
    expect(parseProviderHeaders(new Headers({ 'retry-after-ms': '9'.repeat(400) }), { now: NOW })).toEqual({})
  })

  it('AC-4: returns the first non-empty request id in common-then-caller order', () => {
    const headers = new Headers({ 'request-id': '', 'x-request-id': 'x-1', 'x-vendor-request-id': 'v-1' })
    expect(parseProviderHeaders(headers, { now: NOW, requestIdHeaders: ['x-vendor-request-id'] }))
      .toEqual({ requestId: ProviderRequestId('x-1') })
    expect(parseProviderHeaders(new Headers({ 'request-id': 'r-1', 'x-request-id': 'x-1' }), { now: NOW }))
      .toEqual({ requestId: ProviderRequestId('r-1') })
    expect(parseProviderHeaders(new Headers({ 'x-vendor-request-id': 'v-1' }), {
      now: NOW, requestIdHeaders: ['x-vendor-request-id'],
    })).toEqual({ requestId: ProviderRequestId('v-1') })
    expect(parseProviderHeaders(new Headers({ 'x-vendor-request-id': 'v-1' }), { now: NOW })).toEqual({})
  })
})
