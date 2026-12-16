/**
 * The `usageLedger` fold driven directly over synthetic events with
 * controlled times: attempt counting and replacement, route attribution,
 * the fork-inherited cut, timing counters, and compaction rows.
 */

import { describe, expect, it } from 'vitest'
import { CompactionId } from '@squidharness/squid-compaction'
import { createMessage } from '@squidharness/squid-llm'
import type { AssistantStreamRecord, TokenUsage } from '@squidharness/squid-llm'
import { RetryId } from '@squidharness/squid-llm-retry'
import { SESSION_FORMAT_VERSION, SessionId, SessionLogOffset, SessionSeq } from '@squidharness/squid-session'
import type { SessionEvent, SessionEventMap, SessionEventType, SessionHeader } from '@squidharness/squid-session'
import {
  applyUsageLedger, TOTAL_FIELDS, usageLedgerProjectionDefinition,
} from '@squidharness/squid-session-usage/src/ledger.ts'
import type { UsageLedgerRow, UsageLedgerState } from '@squidharness/squid-session-usage/src/ledger.ts'

const HOUR = 3_600_000
const BASE = 1_800_000_000_000 - (1_800_000_000_000 % HOUR)
const HEADER: SessionHeader = { version: SESSION_FORMAT_VERSION, id: SessionId('ledger'), createdAt: 0, isSeeded: false }

function event<K extends SessionEventType>(type: K, seq: number, time: number, data: SessionEventMap[K]): SessionEvent {
  return { type, seq: SessionSeq(seq), time, data } as SessionEvent<K>
}

function usage(inputTokens: number, outputTokens: number, extra: Partial<TokenUsage> = {}): TokenUsage {
  const total = inputTokens + outputTokens + (extra.cacheReadTokens ?? 0) + (extra.cacheWriteTokens ?? 0)
  return { inputTokens, outputTokens, totalTokens: total, ...extra }
}

function stream(time: number, sample?: TokenUsage, firstToken = true): AssistantStreamRecord[] {
  return [
    ...firstToken ? [{ type: 'text-chunks' as const, time0: time, index: 0, dt: [0], texts: ['hi'] }] : [],
    ...sample === undefined ? [] : [{ type: 'chunk' as const, time, chunk: { type: 'usage' as const, usage: sample } }],
  ]
}

function message(seq: number, time: number, step: number, options: {
  sample?: TokenUsage
  route?: { provider: string; model: string }
  streamSample?: TokenUsage
  firstToken?: number
} = {}): SessionEvent {
  const route = options.route ?? { provider: 'acme', model: 'large' }
  return event('assistant/message', seq, time, {
    turn: 1,
    step,
    message: createMessage({ role: 'assistant', content: [], source: { kind: 'model', ...route } }),
    stream: options.firstToken === undefined
      ? stream(time, options.streamSample, false)
      : [...stream(options.firstToken), ...stream(time, options.streamSample, false)],
    ...options.sample === undefined ? {} : { usage: options.sample },
  })
}

const attempt = (seq: number, time: number, step: number, sample?: TokenUsage, firstToken?: number): SessionEvent =>
  event('assistant/attempt', seq, time, {
    turn: 1,
    step,
    stream: [...firstToken === undefined ? [] : stream(firstToken), ...stream(time, sample, false)],
  })

const header = (seq: number, provider: string, model: string): SessionEvent =>
  event('request/header', seq, BASE, { header: { config: { provider, model } }, reason: 'initial' })

const stepStart = (seq: number, time: number, step: number): SessionEvent => event('step/start', seq, time, { turn: 1, step })
const stepEnd = (seq: number, time: number, step: number): SessionEvent => event('step/end', seq, time, { turn: 1, step })
const retryStarted = (seq: number, step: number): SessionEvent =>
  event('llm/retry-started', seq, BASE, { retryId: RetryId('retry-1'), turn: 1, step, retry: 1 })

function fold(events: readonly SessionEvent[], cut = 0): UsageLedgerState {
  let state = usageLedgerProjectionDefinition.init(HEADER, SessionLogOffset(cut))
  for (const next of events) state = applyUsageLedger(state, next)
  return usageLedgerProjectionDefinition.stateSchema.parse(state)
}

function rowsOf(state: UsageLedgerState): UsageLedgerRow[] {
  return Object.values(state.rows).sort((a, b) => a.hour - b.hour || (a.model ?? '').localeCompare(b.model ?? ''))
}

function row(overrides: Partial<UsageLedgerRow>): UsageLedgerRow {
  const zero = Object.fromEntries(TOTAL_FIELDS.map(field => [field, 0])) as Record<(typeof TOTAL_FIELDS)[number], number>
  return { hour: BASE / HOUR, kind: 'chat', provider: 'acme', model: 'large', ...zero, ...overrides }
}

describe('usageLedger attempts', () => {
  it('AC-1: counts each attempt once, replaces a duplicate settlement, attributes a failed attempt to the latest header, and counts a sample-less attempt as unmeasured', () => {
    const state = fold([
      header(0, 'acme', 'small'),
      header(1, 'acme', 'large'),
      stepStart(2, BASE, 1),
      // A failed attempt, then a duplicate settlement of the same attempt before any retry started.
      attempt(3, BASE + 10, 1, usage(10, 1)),
      attempt(4, BASE + HOUR, 1, usage(30, 3, { cacheReadTokens: 5 })),
      retryStarted(5, 1),
      // The retried attempt succeeds and reports every bucket.
      message(6, BASE + HOUR + 20, 1, {
        sample: usage(100, 20, { cacheReadTokens: 50, cacheWriteTokens: 7, reasoningTokens: 4 }),
      }),
      stepEnd(7, BASE + HOUR + 21, 1),
      stepStart(8, BASE + HOUR + 30, 2),
      attempt(9, BASE + HOUR + 40, 2),
      retryStarted(10, 2),
      attempt(11, BASE + HOUR + 50, 2, { inputTokens: -1, outputTokens: 1, totalTokens: 0 }),
      event('turn/start', 12, BASE + HOUR + 60, { turn: 2 }),
    ])

    // The replaced settlement moved from the first hour, so one row remains.
    expect(rowsOf(state)).toEqual([row({
      hour: BASE / HOUR + 1,
      requests: 2,
      unmeasured: 2,
      inputTokens: 130,
      outputTokens: 23,
      totalTokens: 215,
      cacheReadTokens: 55,
      cacheWriteTokens: 7,
      reasoningTokens: 4,
      reasoningRequests: 1,
    })])
  })

  it('AC-1: replaces a duplicate settlement across hours and drops the emptied row', () => {
    const state = fold([
      header(0, 'acme', 'large'),
      stepStart(1, BASE, 1),
      attempt(2, BASE + 10, 1, usage(10, 1)),
      attempt(3, BASE + HOUR + 10, 1, usage(10, 1)),
    ])
    expect(rowsOf(state)).toEqual([row({ hour: BASE / HOUR + 1, requests: 1, inputTokens: 10, outputTokens: 1, totalTokens: 11 })])
  })

  it('AC-1: uses message.source as the route, falls back to the header, and leaves a routeless row unknown', () => {
    const state = fold([
      stepStart(0, BASE, 1),
      attempt(1, BASE + 1, 1, usage(1, 1)),
      retryStarted(2, 1),
      message(3, BASE + 2, 1, { streamSample: usage(2, 2), route: { provider: '', model: '' } }),
      header(4, 'acme', 'fallback'),
      stepStart(5, BASE + 3, 2),
      message(6, BASE + 4, 2, { sample: usage(3, 3), route: { provider: '', model: 'x' } }),
      stepStart(7, BASE + 5, 3),
      message(8, BASE + 6, 3, { sample: usage(4, 4), route: { provider: 'other', model: 'routed' } }),
    ])
    expect(rowsOf(state).map(({ provider, model, requests, totalTokens }) => ({ provider, model, requests, totalTokens }))).toEqual([
      { provider: 'acme', model: 'fallback', requests: 1, totalTokens: 6 },
      { provider: 'other', model: 'routed', requests: 1, totalTokens: 8 },
      { provider: undefined, model: undefined, requests: 2, totalTokens: 6 },
    ].sort((a, b) => (a.model ?? '').localeCompare(b.model ?? '')))
  })

  it('returns the same state for events it does not read and for a repeated header route', () => {
    const start = fold([header(0, 'acme', 'large')])
    expect(applyUsageLedger(start, header(1, 'acme', 'large'))).toBe(start)
    expect(applyUsageLedger(start, retryStarted(2, 1))).toBe(start)
    expect(applyUsageLedger(start, stepEnd(3, BASE, 1))).toBe(start)
    expect(applyUsageLedger(start, event('turn/start', 4, BASE, { turn: 1 }))).toBe(start)
    const open = applyUsageLedger(start, stepStart(5, BASE, 1))
    expect(applyUsageLedger(open, stepEnd(6, BASE, 1)).openStep).toBeNull()
  })
})

describe('usageLedger fork cut', () => {
  it('AC-2: counts only events at or after the inherited cut while tracking route and steps from inherited events', () => {
    const inherited = [
      header(0, 'acme', 'large'),
      stepStart(1, BASE, 1),
      message(2, BASE + 5, 1, { sample: usage(10, 1), firstToken: BASE + 1 }),
      event('compaction/summary', 3, BASE + 6, {
        compactionId: CompactionId('inherited'),
        summary: [],
        shadowedRange: { start: SessionSeq(0), end: SessionSeq(2) },
        shadowedSeqs: [],
        shadowedTokenCount: 0,
        provider: 'acme',
        model: 'large',
        usage: usage(9, 9),
      }),
      // An inherited message whose step is not open leaves the state as it was.
      message(4, BASE + 7, 9, { sample: usage(1, 1) }),
      stepStart(5, BASE + 7, 2),
      attempt(6, BASE + 8, 2, undefined, BASE + 8),
    ]
    const child = [
      attempt(7, BASE + 9, 2, usage(5, 5)),
      retryStarted(8, 2),
      message(9, BASE + 20, 2, { sample: usage(20, 2) }),
    ]
    const state = fold([...inherited, ...child], inherited.length)
    expect(rowsOf(state)).toEqual([row({
      requests: 2, inputTokens: 25, outputTokens: 7, totalTokens: 32, ttftMs: 1, ttftSteps: 1, decodeMs: 12, decodeTokens: 2,
    })])
    expect(fold(inherited, inherited.length).rows).toEqual({})
  })
})

describe('usageLedger timing', () => {
  it('AC-7: records first-token latency per step and decode only when the message reports output tokens', () => {
    const state = fold([
      header(0, 'acme', 'large'),
      stepStart(1, BASE, 1),
      // The first token of a failed in-step attempt survives the retry.
      attempt(2, BASE + 100, 1, usage(1, 1), BASE + 40),
      retryStarted(3, 1),
      message(4, BASE + 1_040, 1, { sample: usage(10, 50), firstToken: BASE + 900 }),
      stepStart(5, BASE + 2_000, 2),
      message(6, BASE + 2_500, 2, { streamSample: usage(10, 5), firstToken: BASE + 2_100 }),
      stepStart(7, BASE + 3_000, 3),
      message(8, BASE + 3_500, 3, { sample: usage(10, 5) }),
      // A message whose step is not open adds no timing.
      message(9, BASE + 3_600, 4, { sample: usage(1, 1), firstToken: BASE + 3_550 }),
    ])
    expect(rowsOf(state)).toEqual([row({
      requests: 5,
      inputTokens: 32,
      outputTokens: 62,
      totalTokens: 94,
      ttftMs: 40 + 100,
      ttftSteps: 2,
      decodeMs: 1_000,
      decodeTokens: 50,
    })])
  })
})

describe('usageLedger compaction', () => {
  it('AC-11: counts a compaction summary with usage in a compaction row of its route and ignores one without usage', () => {
    const summary = (seq: number, sample?: TokenUsage): SessionEvent => event('compaction/summary', seq, BASE + HOUR, {
      compactionId: CompactionId(`compaction-${seq}`),
      summary: [],
      shadowedRange: { start: SessionSeq(0), end: SessionSeq(1) },
      shadowedSeqs: [],
      shadowedTokenCount: 0,
      provider: 'acme',
      model: 'summarizer',
      ...sample === undefined ? {} : { usage: sample },
    })
    const start = fold([])
    expect(applyUsageLedger(start, summary(0))).toBe(start)
    const state = fold([summary(1, usage(400, 40, { cacheReadTokens: 100 })), summary(2, { inputTokens: 1, outputTokens: 1 })])
    expect(rowsOf(state)).toEqual([row({
      hour: BASE / HOUR + 1,
      kind: 'compaction',
      model: 'summarizer',
      requests: 1,
      unmeasured: 1,
      inputTokens: 400,
      outputTokens: 40,
      totalTokens: 540,
      cacheReadTokens: 100,
    })])
  })
})
