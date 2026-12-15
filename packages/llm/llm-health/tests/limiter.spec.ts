import { describe, expect, it, vi } from 'vitest'
import { Limiter } from '../src/limiter.ts'
import { listing, mount, stubFetch } from './harness.ts'
import type { ScriptedHealth } from './harness.ts'

/** A fetch stand-in whose replies the test releases, recording the peak in flight. */
function gatedFetch() {
  let inFlight = 0
  let peak = 0
  const gates: (() => void)[] = []
  const recorded = stubFetch(() => {
    inFlight += 1
    peak = Math.max(peak, inFlight)
    return new Promise<Response>((resolve) => {
      gates.push(() => {
        inFlight -= 1
        resolve(Response.json({ data: [{ id: 'm' }] }))
      })
    })
  })
  return { ...recorded, gates, peak: () => peak }
}

describe('shared limiter', () => {
  it('AC-10 keeps checkAll at four requests in flight and answers in listProviders order', async () => {
    const fetch = gatedFetch()
    const routes: Record<string, ScriptedHealth> = Object.fromEntries(
      Array.from({ length: 10 }, (_, index) => [`route-${index}`, listing(`https://r${index}.example.test`)]),
    )
    const { service, ctx } = await mount({ ...routes, combo: undefined }, { concurrency: 4 })
    const pending = service.checkAll({}, new AbortController().signal)
    await vi.waitFor(() => { expect(fetch.requests).toHaveLength(4) })
    let settled = false
    void pending.finally(() => { settled = true })
    while (!settled) {
      fetch.gates.shift()?.()
      await new Promise((resolve) => { setTimeout(resolve, 0) })
    }
    const checks = await pending
    expect(fetch.peak()).toBe(4)
    expect(checks.map(check => check.provider)).toEqual(
      ctx.llm.listProviders().map(info => info.id).filter(id => id !== 'combo'),
    )
    expect(checks.every(check => check.result.kind === 'ok')).toBe(true)
  })

  it('AC-10 shares one request between concurrent checks of one route', async () => {
    const fetch = gatedFetch()
    const { service } = await mount({ acme: listing('https://api.acme.test') })
    const signal = new AbortController().signal
    const both = Promise.all([service.check({ provider: 'acme' }, signal), service.check({ provider: 'acme' }, signal)])
    await vi.waitFor(() => { expect(fetch.gates).toHaveLength(1) })
    fetch.gates[0]?.()
    const [first, second] = await both
    expect(fetch.requests).toHaveLength(1)
    expect(first).toEqual(second)
  })

  it('AC-10 counts checks from separate calls against one limit', async () => {
    const fetch = gatedFetch()
    const { service } = await mount({ a: listing('https://a.example.test'), b: listing('https://b.example.test') }, { concurrency: 1 })
    const signal = new AbortController().signal
    const first = service.check({ provider: 'a' }, signal)
    const second = service.check({ provider: 'b' }, signal)
    await vi.waitFor(() => { expect(fetch.requests).toHaveLength(1) })
    fetch.gates.shift()?.()
    await first
    await vi.waitFor(() => { expect(fetch.requests).toHaveLength(2) })
    fetch.gates.shift()?.()
    expect((await second).provider).toBe('b')
  })

  it('AC-12 drops a queued check whose caller leaves before a slot opens', async () => {
    const fetch = gatedFetch()
    const { service } = await mount({ a: listing('https://a.example.test'), b: listing('https://b.example.test') }, { concurrency: 1 })
    const first = service.check({ provider: 'a' }, new AbortController().signal)
    const leaving = new AbortController()
    const queued = service.check({ provider: 'b' }, leaving.signal)
    await vi.waitFor(() => { expect(fetch.requests).toHaveLength(1) })
    leaving.abort()
    await expect(queued).rejects.toMatchObject({ code: 'gateway/cancelled' })
    fetch.gates.shift()?.()
    await first
    expect(fetch.requests.map(request => request.url)).toEqual(['https://a.example.test/models'])
  })

  it('refuses a wait whose signal already aborted, and grants freed slots in order', async () => {
    const limiter = new Limiter(() => 1)
    await expect(limiter.run(AbortSignal.abort(new Error('gone')), () => Promise.resolve(1))).rejects.toThrow('gone')
    const order: number[] = []
    let release: (() => void) | undefined
    const held = limiter.run(new AbortController().signal, () => new Promise<void>((resolve) => { release = resolve }))
    const next = limiter.run(new AbortController().signal, () => { order.push(2); return Promise.resolve() })
    await vi.waitFor(() => { expect(release).toBeDefined() })
    order.push(1)
    release?.()
    await Promise.all([held, next])
    expect(order).toEqual([1, 2])
  })
})
