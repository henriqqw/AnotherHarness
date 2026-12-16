/**
 * The `usage` Remote service over a real Session store and projection
 * registry, with the Session query and projection cache stubbed: the read
 * ladder (live cell, kept ledger, stored row, background index), indexing
 * concurrency and push, deletion, and request validation.
 */

import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { Context } from '@squidharness/cordis'
import type { AssistantStreamRecord, TokenUsage } from '@squidharness/squid-llm'
import SessionStore, { SESSION_FORMAT_VERSION, SessionId, SessionLogOffset, SessionSeq } from '@squidharness/squid-session'
import type { Session, SessionEvent, SessionHeader } from '@squidharness/squid-session'
import SessionProjectionRegistry from '@squidharness/squid-session-projection'
import type { SessionObservation, SessionRecord } from '@squidharness/squid-session-query'
import { RemoteError } from '@squidharness/squid-typert-protocol'
import UsageService from '@squidharness/squid-session-usage'
import type { UsageLedgerState } from '@squidharness/squid-session-usage/src/ledger.ts'

const HOUR = 3_600_000
const AS_OF = Date.parse('2026-12-16T12:00:00Z')
const REQUEST = { timeZone: 'UTC', asOf: AS_OF }

function usage(inputTokens: number, outputTokens: number): TokenUsage {
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens }
}

function usageStream(time: number, sample: TokenUsage): AssistantStreamRecord[] {
  return [{ type: 'chunk', time, chunk: { type: 'usage', usage: sample } }]
}

const headerOf = (id: string, overrides: Partial<SessionHeader> = {}): SessionHeader =>
  ({ version: SESSION_FORMAT_VERSION, id: SessionId(id), createdAt: 1, isSeeded: false, ...overrides })

function attemptEvent(seq: number, time: number, step: number, sample: TokenUsage): SessionEvent {
  return { type: 'assistant/attempt', seq: SessionSeq(seq), time, data: { turn: 1, step, stream: usageStream(time, sample) } }
}

interface Stored {
  header: SessionHeader
  inheritedEventCount?: number
  events: SessionEvent[]
}

interface Harness {
  ctx: Context
  usage: UsageService
  updates: () => number
  records: SessionRecord[]
  stored: Map<string, Stored>
  cached: Map<string, UsageLedgerState>
  observe: Mock<ObserveSession>
  coldSnapshot: ReturnType<typeof vi.fn>
  listSessions: ReturnType<typeof vi.fn>
  warn: ReturnType<typeof vi.spyOn>
}

type ObserveSession = (id: SessionId, options: { signal?: AbortSignal }) => Promise<Partial<SessionObservation>>

const contexts: Context[] = []

afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

async function harness(config: { backfillConcurrency?: number; heatmapDays?: number } = {}): Promise<Harness> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  const records: SessionRecord[] = []
  const stored = new Map<string, Stored>()
  const cached = new Map<string, UsageLedgerState>()
  const listSessions = vi.fn((signal?: AbortSignal) => {
    signal?.throwIfAborted()
    return Promise.resolve(records.map(record => structuredClone(record)))
  })
  const observe = vi.fn<ObserveSession>((id, options) => {
    const entry = stored.get(id)
    if (entry === undefined) return Promise.reject(new Error(`no stored log for ${id}`))
    expect(options).toMatchObject({ projectionMode: 'none' })
    return Promise.resolve({
      header: entry.header,
      inheritedEventCount: SessionLogOffset(entry.inheritedEventCount ?? 0),
      events: entry.events,
      [Symbol.dispose]: vi.fn(),
    } as Partial<SessionObservation>)
  })
  const coldSnapshot = vi.fn()
  ctx.provide('sessionQuery', { listSessions, observeSession: observe } as never)
  ctx.provide('sessionProjectionCache', {
    cachedState: (header: SessionHeader) => cached.get(header.id),
    coldSnapshot,
  } as never)
  const warn = vi.spyOn(ctx.logger, 'warn')
  await ctx.plugin(UsageService, { backfillConcurrency: config.backfillConcurrency ?? 2, heatmapDays: config.heatmapDays ?? 7 })
  let updates = 0
  ctx.on('usage/updated', () => { updates += 1 })
  return {
    ctx,
    usage: ctx.get('usage') as UsageService,
    updates: () => updates,
    records,
    stored,
    cached,
    observe,
    coldSnapshot,
    listSessions,
    warn,
  }
}

/** Resolve after `count` more `usage/updated` emissions. */
function nextUpdates(ctx: Context, count = 1): Promise<void> {
  let seen = 0
  return new Promise((resolve) => {
    const dispose = ctx.on('usage/updated', () => {
      seen += 1
      if (seen < count) return
      dispose()
      resolve()
    })
  })
}

function listed(h: Harness, header: SessionHeader, live = false): void {
  h.records.push({ header, live, persisted: true })
}

function store(h: Harness, entry: Stored): void {
  h.stored.set(entry.header.id, entry)
  listed(h, entry.header)
}

const signal = (): AbortSignal => new AbortController().signal

describe('UsageService indexing', () => {
  it('AC-8: returns at once with unindexed Sessions pending, indexes them at most backfillConcurrency at a time, and pushes after each', async () => {
    const h = await harness({ backfillConcurrency: 2 })
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    for (const id of ['a', 'b', 'c']) {
      store(h, { header: headerOf(id), events: [attemptEvent(0, AS_OF - HOUR, 1, usage(10, 1))] })
    }
    let inFlight = 0
    let peak = 0
    const release: (() => void)[] = []
    const observe = h.observe.getMockImplementation()
    if (observe === undefined) throw new Error('harness observe has no implementation')
    h.observe.mockImplementation(async (id, options) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise<void>(resolve => release.push(resolve))
      inFlight -= 1
      return await observe(id, options)
    })

    const first = await h.usage.summary(REQUEST, signal())
    expect(first.index).toEqual({ sessions: 3, pending: 3, failed: 0 })
    expect(first.allTime.totalTokens).toBe(0)
    expect(h.observe).toHaveBeenCalledTimes(2)
    // A Session already being read is not queued again.
    expect((await h.usage.summary(REQUEST, signal())).index.pending).toBe(3)
    expect(h.observe).toHaveBeenCalledTimes(2)

    const indexed = nextUpdates(h.ctx, 3)
    while (h.updates() < 3) {
      await vi.waitFor(() => { expect(release.length).toBeGreaterThan(0) })
      release.shift()?.()
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    await indexed
    expect(peak).toBe(2)
    expect(h.coldSnapshot).toHaveBeenCalledTimes(3)

    const second = await h.usage.summary(REQUEST, signal())
    expect(second.index).toEqual({ sessions: 3, pending: 0, failed: 0 })
    expect(second.allTime).toMatchObject({ requests: 3, totalTokens: 33 })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('counts a Session whose log cannot be read as failed and keeps a failed write-back non-fatal', async () => {
    const h = await harness()
    listed(h, headerOf('unreadable'))
    store(h, { header: headerOf('stored'), events: [attemptEvent(0, AS_OF, 1, usage(4, 4))] })
    h.coldSnapshot.mockImplementation(() => { throw new Error('disk full') })
    const done = nextUpdates(h.ctx, 2)
    expect((await h.usage.summary(REQUEST, signal())).index).toEqual({ sessions: 2, pending: 2, failed: 0 })
    await done
    const summary = await h.usage.summary(REQUEST, signal())
    expect(summary.index).toEqual({ sessions: 2, pending: 0, failed: 1 })
    expect(summary.today.totalTokens).toBe(8)
    expect(h.warn).toHaveBeenCalledWith(expect.stringContaining('indexing session "unreadable" failed'))
    expect(h.warn).toHaveBeenCalledWith(expect.stringContaining('storing the usage index of session "stored" failed'))
  })

  it('stops indexing silently when the service unloads mid-read', async () => {
    const h = await harness()
    store(h, { header: headerOf('slow'), events: [] })
    let reject: ((error: Error) => void) | undefined
    h.observe.mockImplementation(async () => await new Promise<Partial<SessionObservation>>((_, fail) => { reject = fail }))
    await h.usage.summary(REQUEST, signal())
    await vi.waitFor(() => { expect(reject).toBeDefined() })
    await h.ctx.fiber.dispose()
    reject?.(new Error('aborted'))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(h.warn).not.toHaveBeenCalled()
  })
})

describe('UsageService ledgers', () => {
  it('AC-2: counts a fork\'s inherited usage once, in the parent', async () => {
    const h = await harness()
    const parentEvents = [attemptEvent(0, AS_OF, 1, usage(100, 10)), attemptEvent(1, AS_OF, 2, usage(50, 5))]
    store(h, { header: headerOf('parent'), events: parentEvents })
    store(h, {
      header: headerOf('fork', { isSeeded: true }),
      inheritedEventCount: 2,
      events: [...parentEvents, attemptEvent(2, AS_OF, 3, usage(7, 3))],
    })
    const done = nextUpdates(h.ctx, 2)
    await h.usage.summary(REQUEST, signal())
    await done
    const summary = await h.usage.summary(REQUEST, signal())
    expect(summary.allTime).toMatchObject({ requests: 3, totalTokens: 175 })
  })

  it('reads stored rows without a log read and drops a Session the listing no longer has', async () => {
    const h = await harness()
    const header = headerOf('cached')
    listed(h, header)
    h.cached.set(header.id, {
      cut: 0,
      route: null,
      last: null,
      openStep: null,
      rows: {
        key: {
          hour: Math.floor(AS_OF / HOUR),
          kind: 'chat',
          requests: 1, unmeasured: 0, inputTokens: 2, outputTokens: 2, totalTokens: 4,
          cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, reasoningRequests: 0,
          ttftMs: 0, ttftSteps: 0, decodeMs: 0, decodeTokens: 0,
        },
      },
    })
    const first = await h.usage.summary(REQUEST, signal())
    expect(first.today.totalTokens).toBe(4)
    expect(first.models).toEqual([expect.objectContaining({ kind: 'chat', totalTokens: 4 })])
    expect(h.observe).not.toHaveBeenCalled()
    // A memoized aggregate is reused while no ledger changed.
    expect((await h.usage.summary(REQUEST, signal())).today).toBe(first.today)
    h.records.length = 0
    h.cached.clear()
    expect((await h.usage.summary(REQUEST, signal())).index).toEqual({ sessions: 0, pending: 0, failed: 0 })
  })

  it('reads live Sessions, pushes after a turn or standalone compaction that changed the ledger, and keeps the final ledger after disposal', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(AS_OF)
    const h = await harness()
    let session: Session | undefined
    const owner = await h.ctx.plugin({
      name: 'owner',
      inject: ['sessions'],
      apply: (ctx: Context) => { session = ctx.sessions.create(SessionId('live')) },
    })
    const live = session as Session
    listed(h, live.header, true)

    live.append('turn/start', { turn: 1 })
    live.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    expect(h.updates()).toBe(0)

    live.append('turn/start', { turn: 2 })
    live.append('assistant/attempt', { turn: 2, step: 1, stream: usageStream(AS_OF, usage(6, 6)) })
    live.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
    expect(h.updates()).toBe(1)
    expect((await h.usage.summary(REQUEST, signal())).today.totalTokens).toBe(12)

    live.append('compaction/start', { compactionId: 'c-1' as never, turn: null })
    live.append('compaction/end', { compactionId: 'c-1' as never, turn: null })
    expect(h.updates()).toBe(1)

    await owner.dispose()
    const after = await h.usage.summary(REQUEST, signal())
    expect(after.today.totalTokens).toBe(12)
    expect(after.index.pending).toBe(0)
  })

  it('AC-9: drops a deleted Session and pushes so an open section refreshes', async () => {
    const h = await harness()
    store(h, { header: headerOf('doomed'), events: [attemptEvent(0, AS_OF, 1, usage(1, 1))] })
    const indexed = nextUpdates(h.ctx)
    await h.usage.summary(REQUEST, signal())
    await indexed
    expect((await h.usage.summary(REQUEST, signal())).allTime.totalTokens).toBe(2)

    h.records.length = 0
    h.ctx.emit('api-session/deleted', SessionId('doomed'))
    expect(h.updates()).toBe(2)
    const summary = await h.usage.summary(REQUEST, signal())
    expect(summary.allTime.totalTokens).toBe(0)
    expect(summary.index.sessions).toBe(0)
  })
})

describe('UsageService requests', () => {
  it('AC-21: answers the requested period, 84 days when absent, and memoizes each period apart', async () => {
    const h = await harness()
    const old = Math.floor((AS_OF - 100 * 24 * HOUR) / HOUR)
    h.cached.set(headerOf('old').id, {
      cut: 0,
      route: null,
      last: null,
      openStep: null,
      rows: {
        a: {
          hour: old, kind: 'chat',
          requests: 1, unmeasured: 0, inputTokens: 3, outputTokens: 0, totalTokens: 3,
          cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, reasoningRequests: 0,
          ttftMs: 0, ttftSteps: 0, decodeMs: 0, decodeTokens: 0,
        },
      },
    })
    listed(h, headerOf('old'))
    const recent = await h.usage.summary(REQUEST, signal())
    expect(recent.periodTotals.totalTokens).toBe(0)
    expect(recent.models).toEqual([])
    const all = await h.usage.summary({ ...REQUEST, period: 'all' }, signal())
    expect(all.periodTotals.totalTokens).toBe(3)
    expect(all.models).toHaveLength(1)
    expect((await h.usage.summary({ ...REQUEST, period: '84d' }, signal())).models).toEqual([])
  })

  it('rejects an unknown zone or an invalid instant with gateway/bad-request', async () => {
    const h = await harness()
    for (const request of [
      { timeZone: 'Nowhere/Never', asOf: AS_OF },
      { timeZone: 'UTC', asOf: -1 },
      { timeZone: 'UTC', asOf: 1.5 },
      { timeZone: 42 as never, asOf: AS_OF },
      { timeZone: 'UTC', asOf: AS_OF, period: '1y' as never },
    ]) {
      await expect(h.usage.summary(request, signal())).rejects.toMatchObject({ code: 'gateway/bad-request' })
    }
  })

  it('rejects an aborted request with gateway/cancelled and passes other listing failures through', async () => {
    const h = await harness()
    const controller = new AbortController()
    controller.abort()
    await expect(h.usage.summary(REQUEST, controller.signal)).rejects.toBeInstanceOf(RemoteError)
    await expect(h.usage.summary(REQUEST, controller.signal)).rejects.toMatchObject({ code: 'gateway/cancelled' })
    h.listSessions.mockRejectedValueOnce(new Error('listing failed'))
    await expect(h.usage.summary(REQUEST, signal())).rejects.toThrow('listing failed')
  })
})
