/**
 * Pure summary aggregation: local days per time zone, the Monday week, the
 * quartile heatmap, streaks, and model rows.
 */

import { describe, expect, it } from 'vitest'
import { emptyTotals } from '@squidharness/squid-session-usage/src/ledger.ts'
import type { UsageLedgerRow } from '@squidharness/squid-session-usage/src/ledger.ts'
import {
  addDays, aggregateUsage, heatmapOf, LocalDays, mondayOf, streakOf,
} from '@squidharness/squid-session-usage/src/summary.ts'

const HOUR = 3_600_000
const hourOf = (iso: string): number => Date.parse(iso) / HOUR

function row(iso: string, totalTokens: number, overrides: Partial<UsageLedgerRow> = {}, routed = true): UsageLedgerRow {
  return {
    hour: hourOf(iso),
    kind: 'chat',
    ...routed ? { provider: 'acme', model: 'large' } : {},
    ...emptyTotals(),
    requests: 1,
    inputTokens: totalTokens,
    totalTokens,
    ...overrides,
  }
}

/** Wednesday noon UTC; Monday of its week is 2026-12-14. */
const AS_OF = Date.parse('2026-12-16T12:00:00Z')

const rows: Record<string, UsageLedgerRow> = {
  a: row('2026-12-16T01:00:00Z', 1),
  b: row('2026-12-15T20:00:00Z', 10),
  c: row('2026-12-13T23:00:00Z', 100),
  d: row('2026-12-15T18:00:00Z', 1_000),
}

describe('usage summary days', () => {
  it.each([
    ['UTC', 1, 1_011],
    // UTC-3: 01:00Z on the 16th is still the 15th, so today has nothing yet.
    ['America/Sao_Paulo', 0, 1_011],
    // UTC+5:30: 20:00Z on the 15th is the 16th, 23:00Z on Sunday is Monday,
    // and the hour from 18:00Z starts at 23:30 on the 15th, so all of it stays there.
    ['Asia/Kolkata', 11, 1_111],
  ])('AC-3: covers today and Monday through today in %s', (timeZone, today, week) => {
    const summary = aggregateUsage([rows], new LocalDays(timeZone), AS_OF, 7, 'all')
    expect(summary.today.totalTokens).toBe(today)
    expect(summary.week.totalTokens).toBe(week)
    expect(summary.allTime.totalTokens).toBe(1_111)
    expect(summary.today.requests).toBe(today === 0 ? 0 : today === 1 ? 1 : 2)
  })

  it('rejects an unknown time zone', () => {
    expect(() => new LocalDays('Mars/Olympus_Mons')).toThrow(RangeError)
  })

  it('reads Monday of a week and shifts dates across months', () => {
    expect(mondayOf('2026-12-13')).toBe('2026-12-07')
    expect(mondayOf('2026-12-14')).toBe('2026-12-14')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
})

describe('usage summary heatmap', () => {
  it('AC-4: lists the window ending today with level 0 for idle days and quartile levels 1–4', () => {
    const totals = new Map([
      ['2026-12-10', 1], ['2026-12-11', 2], ['2026-12-12', 3], ['2026-12-13', 4], ['2026-12-14', 5],
      ['2026-12-01', 999],
    ])
    const heatmap = heatmapOf(totals, '2026-12-16', 7)
    expect(heatmap).toEqual([
      { date: '2026-12-10', totalTokens: 1, level: 1 },
      { date: '2026-12-11', totalTokens: 2, level: 2 },
      { date: '2026-12-12', totalTokens: 3, level: 3 },
      { date: '2026-12-13', totalTokens: 4, level: 4 },
      { date: '2026-12-14', totalTokens: 5, level: 4 },
      { date: '2026-12-15', totalTokens: 0, level: 0 },
      { date: '2026-12-16', totalTokens: 0, level: 0 },
    ])
  })

  it('AC-4: gives a single active day level 4 and equal totals one level', () => {
    expect(heatmapOf(new Map([['2026-12-16', 7]]), '2026-12-16', 7).map(day => day.level)).toEqual([0, 0, 0, 0, 0, 0, 4])
    const equal = heatmapOf(new Map([['2026-12-15', 7], ['2026-12-16', 7]]), '2026-12-16', 7)
    expect(equal.slice(-2).map(day => day.level)).toEqual([4, 4])
    expect(heatmapOf(new Map(), '2026-12-16', 14).every(day => day.level === 0)).toBe(true)
  })
})

describe('usage summary streaks', () => {
  const active = (...dates: string[]): Map<string, number> => new Map(dates.map(date => [date, 5]))

  it('AC-5: counts the run ending today, or yesterday while today is unused, and the best run in the history', () => {
    expect(streakOf(active('2026-12-15', '2026-12-16'), '2026-12-16')).toEqual({ current: 2, best: 2 })
    expect(streakOf(active('2026-12-14', '2026-12-15'), '2026-12-16')).toEqual({ current: 2, best: 2 })
    expect(streakOf(active('2026-12-14'), '2026-12-16')).toEqual({ current: 0, best: 1 })
    expect(streakOf(active('2026-11-01', '2026-11-02', '2026-11-03', '2026-12-16'), '2026-12-16'))
      .toEqual({ current: 1, best: 3 })
    expect(streakOf(new Map([['2026-12-16', 0]]), '2026-12-16')).toEqual({ current: 0, best: 0 })
  })
})

describe('usage summary models', () => {
  it('groups rows by kind and route across Sessions and orders them by total tokens', () => {
    const summary = aggregateUsage([
      { a: row('2026-12-16T01:00:00Z', 5), b: row('2026-12-16T02:00:00Z', 50, { kind: 'compaction' }) },
      { c: row('2026-12-16T03:00:00Z', 5), d: row('2026-12-16T04:00:00Z', 5, {}, false) },
      { e: row('2026-12-16T05:00:00Z', 5, { provider: 'acme', model: 'other' }) },
    ], new LocalDays('UTC'), AS_OF, 7, 'all')
    expect(summary.models.map(({ kind, provider, model, totalTokens, requests }) => ({ kind, provider, model, totalTokens, requests })))
      .toEqual([
        { kind: 'compaction', provider: 'acme', model: 'large', totalTokens: 50, requests: 1 },
        { kind: 'chat', provider: 'acme', model: 'large', totalTokens: 10, requests: 2 },
        { kind: 'chat', provider: 'acme', model: 'other', totalTokens: 5, requests: 1 },
        { kind: 'chat', provider: undefined, model: undefined, totalTokens: 5, requests: 1 },
      ])
    expect(summary.heatmap).toHaveLength(7)
    expect(summary.streak).toEqual({ current: 1, best: 1 })
  })
})
