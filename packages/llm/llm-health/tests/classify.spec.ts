import { describe, expect, it } from 'vitest'
import type { LlmHealthRequest } from '@squidharness/squid-llm'
import { probe } from '../src/probe.ts'
import { listing, stubFetch } from './harness.ts'

const keyInfo: LlmHealthRequest = {
  url: 'https://openrouter.ai/api/v1/key',
  headers: { authorization: 'Bearer fixture-key' },
  reads: 'key-info',
  verifiesKey: true,
}

async function classify(response: Response, request: LlmHealthRequest = listing('https://api.acme.test'), now = 0) {
  stubFetch(() => response)
  return probe(request, { timeoutMs: 10_000, signal: new AbortController().signal, now: () => now })
}

describe('result classification', () => {
  it('AC-3 maps a rejected key to auth with its status', async () => {
    expect(await classify(new Response('denied', { status: 401 }))).toEqual({ kind: 'auth', status: 401 })
    expect(await classify(new Response(null, { status: 403 }))).toEqual({ kind: 'auth', status: 403 })
  })

  it('AC-3 maps 429 to rate-limited with the provider delay, in seconds or as a date', async () => {
    expect(await classify(new Response('', { status: 429, headers: { 'retry-after': '30' } })))
      .toEqual({ kind: 'rate-limited', retryAfterMs: 30_000 })
    const now = Date.parse('2026-01-01T00:00:00Z')
    expect(await classify(new Response('', { status: 429, headers: { 'retry-after': 'Thu, 01 Jan 2026 00:00:05 GMT' } }), undefined, now))
      .toEqual({ kind: 'rate-limited', retryAfterMs: 5000 })
    expect(await classify(new Response('', { status: 429 }))).toEqual({ kind: 'rate-limited' })
  })

  it('AC-3 maps a missing listing to unverifiable and other statuses to error', async () => {
    expect(await classify(new Response('', { status: 404 }))).toEqual({ kind: 'unverifiable', status: 404 })
    expect(await classify(new Response('', { status: 405 }))).toEqual({ kind: 'unverifiable', status: 405 })
    expect(await classify(new Response('', { status: 500 }))).toEqual({ kind: 'error', status: 500 })
    const stuck = new ReadableStream({ cancel() { throw new Error('cannot cancel') } })
    expect(await classify(new Response(stuck, { status: 503 }))).toEqual({ kind: 'error', status: 503 })
    expect(await classify(new Response('', { status: 302, headers: { location: '/login' } }))).toEqual({ kind: 'error', status: 302 })
  })

  it('AC-3 maps a 2xx reply that is not a listing to error with its status', async () => {
    expect(await classify(Response.json({ object: 'list' }))).toEqual({ kind: 'error', status: 200 })
    expect(await classify(new Response('<html></html>', { status: 200 }))).toEqual({ kind: 'error', status: 200 })
    expect(await classify(Response.json({ models: [{ name: 'models/g' }, 'skip'] })))
      .toMatchObject({ kind: 'ok', modelCount: 1 })
  })

  it('AC-8 reads an OpenRouter key reply as ok without a model count', async () => {
    const result = await classify(Response.json({ data: { label: 'fixture' } }), keyInfo)
    expect(result).toMatchObject({ kind: 'ok', keyVerified: true })
    expect(result).not.toHaveProperty('modelCount')
    expect(await classify(Response.json([]), keyInfo)).toEqual({ kind: 'error', status: 200 })
    expect(await classify(Response.json(null), keyInfo)).toEqual({ kind: 'error', status: 200 })
    expect(await classify(new Response('', { status: 401 }), keyInfo)).toEqual({ kind: 'auth', status: 401 })
  })

  it('AC-8 reports a listing that does not check keys as not key-verified', async () => {
    expect(await classify(Response.json({ data: [{ id: 'a' }] }), listing('https://free.acme.test', false)))
      .toMatchObject({ kind: 'ok', modelCount: 1, keyVerified: false })
  })
})
