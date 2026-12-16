/**
 * The section's fetch discipline, its period and provider routes, and the
 * ratios it derives (session/0002 AC-6, AC-7, AC-9; client/0004 AC-21).
 */

import { describe, expect, it, vi } from 'vitest'
import type { RemoteResult } from '@squidharness/squid-api-remotes/client'
import { RemoteError } from '@squidharness/squid-client-test-runtime'
import type { UsageSummary, UsageSummaryRequest } from '@squidharness/squid-session-usage/client'
import { UsageController, usageEfficiency, type UsageSource } from '../src/client/usage-controller.ts'
import { summary, totals } from './summary-fixture.client.ts'

interface Pending {
  request: Parameters<UsageSource['summary']>[0]
  settle: (result: RemoteResult<UsageSummary>) => void
  fail: (error: Error) => void
}

function bench(providers: UsageSource['providers'] = async () => await Promise.resolve({ ok: true, value: [] })) {
  const pending: Pending[] = []
  const fetchSummary = vi.fn(async (request: UsageSummaryRequest) => await new Promise<RemoteResult<UsageSummary>>((settle, fail) => {
    pending.push({ request, settle, fail })
  }))
  const source: UsageSource = {
    summary: fetchSummary,
    providers: vi.fn(providers),
    timeZone: () => 'Asia/Kolkata',
    now: () => 1_774_000_000_000,
  }
  const openProvider = vi.fn()
  const controller = new UsageController(source, openProvider)
  const face = controller.inject()
  return { controller, face, fetchSummary, openProvider, pending, source, state: () => face.hooks.usageSection.getSnapshot() }
}

const ok = (value: UsageSummary): RemoteResult<UsageSummary> => ({ ok: true, value })

describe('UsageController', () => {
  it('asks for nothing until the section loads, then sends the browser zone and instant', async () => {
    const { controller, face, fetchSummary, pending, state } = bench()
    controller.invalidate()
    expect(fetchSummary).not.toHaveBeenCalled()
    expect(state()).toEqual({ summary: null, failed: false, period: '84d', providers: new Set() })

    face.load()
    expect(pending[0]!.request).toEqual({ timeZone: 'Asia/Kolkata', asOf: 1_774_000_000_000, period: '84d' })
    const first = summary({ streak: { current: 2, best: 5 } })
    pending[0]!.settle(ok(first))
    await vi.waitFor(() => { expect(state().summary).toBe(first) })
    expect(state().failed).toBe(false)
  })

  it('AC-9: keeps one request in flight and folds invalidations into one queued refetch', async () => {
    const { controller, face, fetchSummary, pending, state } = bench()
    face.load()
    controller.invalidate()
    controller.invalidate()
    expect(fetchSummary).toHaveBeenCalledTimes(1)

    pending[0]!.settle(ok(summary()))
    await vi.waitFor(() => { expect(fetchSummary).toHaveBeenCalledTimes(2) })
    const latest = summary({ index: { sessions: 3, pending: 0, failed: 0 } })
    pending[1]!.settle(ok(latest))
    await vi.waitFor(() => { expect(state().summary).toBe(latest) })

    controller.invalidate()
    expect(fetchSummary).toHaveBeenCalledTimes(3)
  })

  it('keeps the last summary and marks the failure on an error result or a rejection', async () => {
    const { face, pending, state } = bench()
    face.load()
    pending[0]!.settle({ ok: false, error: new RemoteError('gateway/internal', 'down', {}) })
    await vi.waitFor(() => { expect(state()).toMatchObject({ summary: null, failed: true }) })

    face.load()
    const shown = summary()
    pending[1]!.settle(ok(shown))
    await vi.waitFor(() => { expect(state()).toMatchObject({ summary: shown, failed: false }) })

    face.load()
    pending[2]!.fail(new Error('socket closed'))
    await vi.waitFor(() => { expect(state()).toMatchObject({ summary: shown, failed: true }) })
  })

  it('AC-21: asks for a chosen period at once, and ignores the period already shown', async () => {
    const { face, fetchSummary, pending, state } = bench()
    face.setPeriod('84d')
    expect(fetchSummary).not.toHaveBeenCalled()
    face.setPeriod('7d')
    expect(state().period).toBe('7d')
    expect(pending[0]!.request.period).toBe('7d')
    pending[0]!.settle(ok(summary()))
    await vi.waitFor(() => { expect(state().summary).not.toBeNull() })
    face.setPeriod('all')
    expect(pending[1]!.request.period).toBe('all')
  })

  it('AC-21: keeps the non-virtual provider routes so rows link to their cards, and the last list when listing fails', async () => {
    const routes = vi.fn<UsageSource['providers']>()
      .mockResolvedValueOnce({ ok: true, value: [{ id: 'acme' }, { id: 'combo', virtual: true }] })
      .mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'down', {}) })
      .mockRejectedValueOnce(new Error('socket closed'))
    const { face, openProvider, pending, state } = bench(routes)
    face.load()
    pending[0]!.settle(ok(summary()))
    await vi.waitFor(() => { expect(state().providers).toEqual(new Set(['acme'])) })
    await new Promise(resolve => setTimeout(resolve, 0))
    face.load()
    pending[1]!.settle(ok(summary()))
    await vi.waitFor(() => { expect(state().failed).toBe(false) })
    await new Promise(resolve => setTimeout(resolve, 0))
    face.load()
    await vi.waitFor(() => { expect(pending).toHaveLength(3) })
    pending[2]!.settle(ok(summary()))
    await vi.waitFor(() => { expect(routes).toHaveBeenCalledTimes(3) })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(state().providers).toEqual(new Set(['acme']))
    face.openProvider('acme')
    expect(openProvider).toHaveBeenCalledWith('acme')
  })

  it('drops a fetch that lands after disposal and starts no other', async () => {
    const { controller, face, fetchSummary, pending, state } = bench()
    face.load()
    controller.invalidate()
    controller.dispose()
    pending[0]!.settle(ok(summary()))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(state().summary).toBeNull()
    face.load()
    expect(fetchSummary).toHaveBeenCalledTimes(1)
  })
})

describe('usageEfficiency', () => {
  it('AC-6: reads cache reads over input plus cache reads, ignoring cache writes', () => {
    expect(usageEfficiency(totals({ inputTokens: 300, cacheReadTokens: 100, cacheWriteTokens: 600 })).cacheHitPercent).toBe('25')
    expect(usageEfficiency(totals({ cacheWriteTokens: 50 })).cacheHitPercent).toBeNull()
  })

  it('AC-7: divides decode tokens by decode seconds and first-token time by measured steps', () => {
    expect(usageEfficiency(totals({ decodeTokens: 900, decodeMs: 3_000, ttftMs: 1_500, ttftSteps: 3 })))
      .toEqual({ cacheHitPercent: null, tokensPerSecond: 300, ttftMs: 500 })
    expect(usageEfficiency(totals({ outputTokens: 40 }))).toEqual({ cacheHitPercent: null, tokensPerSecond: null, ttftMs: null })
  })
})
