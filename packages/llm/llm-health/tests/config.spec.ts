import { describe, expect, it, vi } from 'vitest'
import { createVolatile, updateVolatile } from '@anotherharness/cosmokit'
import ProviderHealthService from '../src/index.ts'
import type { Config } from '../src/index.ts'
import { hang, listing, mount, stubFetch } from './harness.ts'

describe('Config', () => {
  it('AC-13 fills the defaults', () => {
    const config = ProviderHealthService.Config({})
    expect(config.concurrency.get()).toBe(4)
    expect(config.timeoutMs.get()).toBe(10_000)
  })

  it.each([
    ['concurrency', 0], ['concurrency', 17], ['concurrency', 1.5],
    ['timeoutMs', 999], ['timeoutMs', 60_001],
  ] as const)('AC-13 refuses %s = %d, naming the field', (field, value) => {
    expect(() => ProviderHealthService.Config({ [field]: value })).toThrow(field)
  })

  it('AC-13 applies a live timeout edit to the next check without remounting', async () => {
    vi.useFakeTimers()
    stubFetch((_url, init) => hang(init))
    const { service, fiber } = await mount({ acme: listing('https://api.acme.test') }, { timeoutMs: 5000 })
    updateVolatile((fiber.config as Config).timeoutMs, createVolatile(1000))
    const pending = service.check({ provider: 'acme' }, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(1000)
    expect((await pending).result).toEqual({ kind: 'unreachable', timedOut: true })
  })

  it('AC-13 applies a live concurrency edit to the next admission', async () => {
    const gates: (() => void)[] = []
    const { requests } = stubFetch(() => new Promise<Response>((resolve) => {
      gates.push(() => { resolve(Response.json({ data: [] })) })
    }))
    const { service, fiber } = await mount(
      { a: listing('https://a.example.test'), b: listing('https://b.example.test') },
      { concurrency: 1 },
    )
    updateVolatile((fiber.config as Config).concurrency, createVolatile(2))
    const all = service.checkAll({}, new AbortController().signal)
    await vi.waitFor(() => { expect(requests).toHaveLength(2) })
    for (const gate of gates) gate()
    expect(await all).toHaveLength(2)
  })
})
