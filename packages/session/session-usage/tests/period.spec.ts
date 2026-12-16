/**
 * The usage summary period (client/0004 AC-21): the period totals and the
 * model rows count the last 7, 30, or 84 local days ending today, or every
 * day, while today, this week, all time, the streaks, and the heatmap stay
 * whole.
 */

import { describe, expect, it } from 'vitest'
import { emptyTotals } from '@squidharness/squid-session-usage/src/ledger.ts'
import type { UsageLedgerRow } from '@squidharness/squid-session-usage/src/ledger.ts'
import { aggregateUsage, LocalDays, periodStart } from '@squidharness/squid-session-usage/src/summary.ts'
import type { UsagePeriod } from '@squidharness/squid-session-usage/src/types.ts'

const HOUR = 3_600_000

function row(iso: string, totalTokens: number, model: string): UsageLedgerRow {
  return {
    hour: Date.parse(iso) / HOUR, kind: 'chat', provider: 'acme', model,
    ...emptyTotals(), requests: 1, inputTokens: totalTokens, totalTokens,
  }
}

/** Wednesday noon UTC. */
const AS_OF = Date.parse('2026-12-16T12:00:00Z')

const rows: Record<string, UsageLedgerRow> = {
  today: row('2026-12-16T01:00:00Z', 1, 'today'),
  sixDaysAgo: row('2026-12-10T05:00:00Z', 10, 'week'),
  sevenDaysAgo: row('2026-12-09T05:00:00Z', 100, 'month'),
  twentyNineDaysAgo: row('2026-11-17T05:00:00Z', 1_000, 'month'),
  thirtyDaysAgo: row('2026-11-16T05:00:00Z', 10_000, 'quarter'),
  eightyThreeDaysAgo: row('2026-09-24T05:00:00Z', 100_000, 'quarter'),
  eightyFourDaysAgo: row('2026-09-23T05:00:00Z', 1_000_000, 'old'),
  // A clock-skewed future hour counts in all time but in no bounded period.
  tomorrow: row('2026-12-17T05:00:00Z', 10_000_000, 'future'),
}

describe('usage summary period', () => {
  it.each<[UsagePeriod, number, string[]]>([
    ['7d', 11, ['week', 'today']],
    ['30d', 1_111, ['month', 'week', 'today']],
    ['84d', 111_111, ['quarter', 'month', 'week', 'today']],
    ['all', 11_111_111, ['future', 'old', 'quarter', 'month', 'week', 'today']],
  ])('AC-21: %s counts its local days ending today in the period totals and model rows', (period, total, models) => {
    const summary = aggregateUsage([rows], new LocalDays('UTC'), AS_OF, 7, period)
    expect(summary.periodTotals.totalTokens).toBe(total)
    expect(summary.models.map(model => model.model)).toEqual(models)
    expect(summary.today.totalTokens).toBe(1)
    expect(summary.allTime.totalTokens).toBe(11_111_111)
    expect(summary.heatmap).toHaveLength(7)
  })

  it('AC-21: starts each bounded period on its first local day, and leaves all unbounded', () => {
    expect(periodStart('7d', '2026-12-16')).toBe('2026-12-10')
    expect(periodStart('30d', '2026-12-16')).toBe('2026-11-17')
    expect(periodStart('84d', '2026-12-16')).toBe('2026-09-24')
    expect(periodStart('all', '2026-12-16')).toBeUndefined()
  })

  it('AC-21: follows the local day of the request zone', () => {
    // 02:00Z on the 10th is the 10th in UTC but still the 9th in UTC-3, before that zone's 7d start.
    const edge = { edge: row('2026-12-10T02:00:00Z', 5, 'edge') }
    expect(aggregateUsage([edge], new LocalDays('UTC'), AS_OF, 7, '7d').periodTotals.totalTokens).toBe(5)
    expect(aggregateUsage([edge], new LocalDays('America/Sao_Paulo'), AS_OF, 7, '7d').periodTotals.totalTokens).toBe(0)
  })
})
