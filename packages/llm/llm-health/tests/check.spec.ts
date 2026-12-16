import { describe, expect, it, vi } from 'vitest'
import { RemoteError } from '@squidharness/squid-typert-protocol'
import { hang, listing, mount, stubFetch } from './harness.ts'

const listingOf = (count: number) => Response.json({ data: Array.from({ length: count }, (_, index) => ({ id: `m${index}` })) })

describe('providerHealth.check', () => {
  it('AC-1 sends one bodiless GET with the key and attribution, and reports the listing', async () => {
    const { requests } = stubFetch(() => listingOf(3))
    const { service } = await mount({ acme: listing('https://api.acme.test/v1') })
    const check = await service.check({ provider: 'acme' }, new AbortController().signal)
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      url: 'https://api.acme.test/v1/models',
      method: 'GET',
      body: undefined,
      headers: { authorization: 'Bearer fixture-key', 'user-agent': 'fixture-agent' },
    })
    expect(check.provider).toBe('acme')
    expect(check.result).toMatchObject({ kind: 'ok', modelCount: 3, keyVerified: true })
    expect(check.result.kind === 'ok' && check.result.latencyMs).toBeGreaterThanOrEqual(0)
    expect(check.checkedAt).toBeGreaterThan(0)
  })

  it('AC-4 reports a refused connection as unreachable without a timeout', async () => {
    stubFetch(() => Promise.reject(new TypeError('fetch failed')))
    const { service } = await mount({ acme: listing('https://api.acme.test') })
    expect((await service.check({ provider: 'acme' }, new AbortController().signal)).result)
      .toEqual({ kind: 'unreachable', timedOut: false })
  })

  it('AC-4 aborts a request that outlives timeoutMs and reports the timeout', async () => {
    vi.useFakeTimers()
    const { requests } = stubFetch((_url, init) => hang(init))
    const { service } = await mount({ acme: listing('https://api.acme.test') }, { timeoutMs: 1000 })
    const pending = service.check({ provider: 'acme' }, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(1000)
    expect((await pending).result).toEqual({ kind: 'unreachable', timedOut: true })
    expect(requests[0]?.signal?.aborted).toBe(true)
  })

  it('AC-4 reports a body that outlives timeoutMs as a timeout', async () => {
    vi.useFakeTimers()
    stubFetch((_url, init) => new Response(new ReadableStream({
      start(controller) {
        init?.signal?.addEventListener('abort', () => { controller.error(new DOMException('aborted', 'AbortError')) })
      },
    }), { status: 200 }))
    const { service } = await mount({ acme: listing('https://api.acme.test') }, { timeoutMs: 1000 })
    const pending = service.check({ provider: 'acme' }, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(1000)
    expect((await pending).result).toEqual({ kind: 'unreachable', timedOut: true })
  })

  it('AC-5 reports a missing credential as auth without sending, alone and in checkAll', async () => {
    const { requests } = stubFetch(() => listingOf(1))
    const { service } = await mount({ keyless: 'missing-credential' })
    const signal = new AbortController().signal
    expect((await service.check({ provider: 'keyless' }, signal)).result).toEqual({ kind: 'auth' })
    expect((await service.checkAll({}, signal)).map(check => check.result)).toEqual([{ kind: 'auth' }])
    expect(requests).toHaveLength(0)
  })

  it('AC-5 reports a keyless custom listing as ok without a verified key', async () => {
    stubFetch(() => listingOf(2))
    const { service } = await mount({ local: listing('http://127.0.0.1:8080/v1', false) })
    expect((await service.check({ provider: 'local' }, new AbortController().signal)).result)
      .toMatchObject({ kind: 'ok', modelCount: 2, keyVerified: false })
  })

  it('AC-6 reports a route without a token-free check, or one whose builder fails, as unverifiable', async () => {
    const { requests } = stubFetch(() => listingOf(1))
    const { service } = await mount({ bedrock: undefined, broken: 'broken' })
    const signal = new AbortController().signal
    expect((await service.check({ provider: 'bedrock' }, signal)).result).toEqual({ kind: 'unverifiable' })
    expect((await service.check({ provider: 'broken' }, signal)).result).toEqual({ kind: 'unverifiable' })
    expect(requests).toHaveLength(0)
  })

  it('AC-12 rejects an unregistered or virtual route', async () => {
    const { service } = await mount({ acme: listing('https://api.acme.test'), combo: undefined })
    const signal = new AbortController().signal
    for (const provider of ['missing', 'combo']) {
      await expect(service.check({ provider }, signal)).rejects.toMatchObject({
        code: 'provider-health/unknown-provider', details: { provider },
      })
    }
  })

  it('AC-12 fails a cancelled call with gateway/cancelled and aborts the request', async () => {
    const { requests } = stubFetch((_url, init) => hang(init))
    const { service } = await mount({ acme: listing('https://api.acme.test') })
    const controller = new AbortController()
    const pending = service.check({ provider: 'acme' }, controller.signal)
    await vi.waitFor(() => { expect(requests).toHaveLength(1) })
    controller.abort()
    const error: unknown = await pending.catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(RemoteError)
    expect(error).toMatchObject({ code: 'gateway/cancelled' })
    expect(requests[0]?.signal?.aborted).toBe(true)
  })

  it('AC-12 fails at once when the caller already aborted, and when the plugin is disposed', async () => {
    const { requests } = stubFetch((_url, init) => hang(init))
    const { service, fiber } = await mount({ acme: listing('https://api.acme.test') })
    await expect(service.check({ provider: 'acme' }, AbortSignal.abort())).rejects.toMatchObject({ code: 'gateway/cancelled' })
    expect(requests).toHaveLength(0)
    const pending = service.check({ provider: 'acme' }, new AbortController().signal)
    await vi.waitFor(() => { expect(requests).toHaveLength(1) })
    await fiber.dispose()
    await expect(pending).rejects.toMatchObject({ code: 'gateway/cancelled' })
    expect(requests[0]?.signal?.aborted).toBe(true)
  })

  it('AC-12 keeps the request while another caller still waits on it', async () => {
    let answer: ((response: Response) => void) | undefined
    const { requests } = stubFetch(() => new Promise<Response>((resolve) => { answer = resolve }))
    const { service } = await mount({ acme: listing('https://api.acme.test') })
    const leaving = new AbortController()
    const first = service.check({ provider: 'acme' }, leaving.signal)
    const second = service.check({ provider: 'acme' }, new AbortController().signal)
    await vi.waitFor(() => { expect(requests).toHaveLength(1) })
    leaving.abort()
    await expect(first).rejects.toMatchObject({ code: 'gateway/cancelled' })
    expect(requests[0]?.signal?.aborted).toBe(false)
    answer?.(listingOf(1))
    expect((await second).result).toMatchObject({ kind: 'ok', modelCount: 1 })
  })

  it('AC-15 serializes a result without headers, credentials, or URLs', async () => {
    stubFetch(url => url.includes('denied') ? new Response('', { status: 401 }) : listingOf(1))
    const { service } = await mount({
      acme: listing('https://api.acme.test/v1?token=fixture-query'),
      denied: listing('https://denied.acme.test'),
    })
    const serialized = JSON.stringify(await service.checkAll({}, new AbortController().signal))
    for (const leak of ['fixture-key', 'fixture-agent', 'fixture-query', 'Bearer', 'acme.test', 'authorization']) {
      expect(serialized).not.toContain(leak)
    }
  })
})
