/**
 * Pure aggregation of ledger rows into a usage summary for one time zone and
 * instant. Each UTC hour belongs to the local date of its first minute.
 *
 * @module @squidharness/squid-session-usage/summary
 */

import { addTotals, emptyTotals } from './ledger.ts'
import type { UsageLedgerRow } from './ledger.ts'
import type {
  UsageHeatmapDay, UsageHeatmapLevel, UsageModelRow, UsagePeriod, UsageStreak, UsageSummary,
} from './types.ts'

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

/** Local days each bounded period covers, ending today. */
const PERIOD_DAYS: Readonly<Record<Exclude<UsagePeriod, 'all'>, number>> = { '7d': 7, '30d': 30, '84d': 84 }

/**
 * First local date of a period ending today.
 * @param period - the requested period.
 * @param today - the period's last date.
 * @returns the first date, or undefined for `'all'`, which has no lower bound.
 */
export function periodStart(period: UsagePeriod, today: string): string | undefined {
  return period === 'all' ? undefined : addDays(today, 1 - PERIOD_DAYS[period])
}

/** Summary fields that depend only on ledger rows, the zone, the local date, and the period. */
export type UsageAggregate = Omit<UsageSummary, 'index'>

/**
 * Local dates of UTC hours in one time zone, cached per hour.
 */
export class LocalDays {
  private readonly format: Intl.DateTimeFormat
  private readonly cache = new Map<number, string>()

  /**
   * @param timeZone - an IANA zone `Intl.DateTimeFormat` accepts.
   * @throws RangeError when the zone is unknown.
   */
  constructor(timeZone: string) {
    this.format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  }

  /**
   * Local date of an instant.
   * @param epochMs - epoch milliseconds.
   * @returns the local `YYYY-MM-DD` date.
   */
  dateOf(epochMs: number): string {
    const fields = Object.fromEntries(this.format.formatToParts(epochMs).map(part => [part.type, part.value]))
    return `${fields.year}-${fields.month}-${fields.day}`
  }

  /**
   * Local date that contains the first minute of a UTC hour.
   * @param hour - `floor(epoch ms / 3_600_000)`.
   * @returns the local `YYYY-MM-DD` date.
   */
  dateOfHour(hour: number): string {
    let date = this.cache.get(hour)
    if (date === undefined) {
      date = this.dateOf(hour * HOUR_MS)
      this.cache.set(hour, date)
    }
    return date
  }
}

/**
 * Calendar arithmetic on a `YYYY-MM-DD` date, independent of any zone.
 * @param date - the start date.
 * @param days - days to add; negative moves back.
 * @returns the shifted `YYYY-MM-DD` date.
 */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

/**
 * Monday of the ISO week that contains a date.
 * @param date - a `YYYY-MM-DD` date.
 * @returns the Monday on or before it.
 */
export function mondayOf(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  return addDays(date, -((weekday + 6) % 7))
}

/**
 * Nearest-rank percentile of an ascending list.
 * @param sorted - non-empty ascending values.
 * @param fraction - percentile as a fraction in (0, 1].
 * @returns the value at rank `ceil(fraction × n)`.
 */
function nearestRank(sorted: readonly number[], fraction: number): number {
  return sorted[Math.ceil(fraction * sorted.length) - 1] as number
}

/**
 * Heatmap cells for the window ending today, with quartile levels.
 * @param totals - total tokens per local date.
 * @param today - the window's last date.
 * @param days - window length.
 * @returns `days` cells, oldest first.
 */
export function heatmapOf(totals: ReadonlyMap<string, number>, today: string, days: number): UsageHeatmapDay[] {
  const dates = Array.from({ length: days }, (_, index) => addDays(today, index - days + 1))
  const active = dates.map(date => totals.get(date) ?? 0).filter(total => total > 0).sort((a, b) => a - b)
  const [q1, q2, q3] = active.length === 0 ? [0, 0, 0] : [0.25, 0.5, 0.75].map(p => nearestRank(active, p)) as [number, number, number]
  return dates.map((date) => {
    const totalTokens = totals.get(date) ?? 0
    let level: UsageHeatmapLevel = 0
    if (totalTokens > 0) level = totalTokens >= q3 ? 4 : totalTokens >= q2 ? 3 : totalTokens >= q1 ? 2 : 1
    return { date, totalTokens, level }
  })
}

/**
 * Current and best runs of active days.
 * @param totals - total tokens per local date over the whole history.
 * @param today - the local date of the summary instant.
 * @returns the streak; current counts back from today, or from yesterday while today is inactive.
 */
export function streakOf(totals: ReadonlyMap<string, number>, today: string): UsageStreak {
  const active = new Set([...totals].filter(([, total]) => total > 0).map(([date]) => date))
  let best = 0
  for (const date of active) {
    if (active.has(addDays(date, -1))) continue
    let run = 1
    while (active.has(addDays(date, run))) run += 1
    best = Math.max(best, run)
  }
  let cursor = active.has(today) ? today : addDays(today, -1)
  let current = 0
  while (active.has(cursor)) {
    current += 1
    cursor = addDays(cursor, -1)
  }
  return { current, best }
}

function modelKey(row: UsageLedgerRow): string {
  return JSON.stringify([row.kind, row.provider ?? null, row.model ?? null])
}

/** Total tokens descending, then the row key, so equal totals keep one order. */
function compareModels([leftKey, left]: [string, UsageModelRow], [rightKey, right]: [string, UsageModelRow]): number {
  return right.totalTokens - left.totalTokens || leftKey.localeCompare(rightKey)
}

/**
 * Aggregate every Session's ledger rows for one zone and local date.
 * @param ledgers - row tables of every counted Session.
 * @param days - the zone's local-date reader.
 * @param asOf - the client's current epoch milliseconds.
 * @param heatmapDays - heatmap window length in local days.
 * @param period - window of the period totals and model rows; `'all'` counts every row.
 * @returns totals, model rows, heatmap, and streak.
 */
export function aggregateUsage(
  ledgers: Iterable<Readonly<Record<string, UsageLedgerRow>>>,
  days: LocalDays,
  asOf: number,
  heatmapDays: number,
  period: UsagePeriod,
): UsageAggregate {
  const today = days.dateOf(asOf)
  const monday = mondayOf(today)
  const start = periodStart(period, today)
  const totals = { today: emptyTotals(), week: emptyTotals(), allTime: emptyTotals(), periodTotals: emptyTotals() }
  const models = new Map<string, UsageModelRow>()
  const daily = new Map<string, number>()
  for (const rows of ledgers) {
    for (const row of Object.values(rows)) {
      const date = days.dateOfHour(row.hour)
      addTotals(totals.allTime, row)
      if (date >= monday && date <= today) addTotals(totals.week, row)
      if (date === today) addTotals(totals.today, row)
      daily.set(date, (daily.get(date) ?? 0) + row.totalTokens)
      if (start !== undefined && (date < start || date > today)) continue
      addTotals(totals.periodTotals, row)
      const key = modelKey(row)
      let model = models.get(key)
      if (model === undefined) {
        model = {
          kind: row.kind,
          ...row.provider === undefined || row.model === undefined ? {} : { provider: row.provider, model: row.model },
          ...emptyTotals(),
        }
        models.set(key, model)
      }
      addTotals(model, row)
    }
  }
  return {
    ...totals,
    models: [...models].sort(compareModels).map(([, model]) => model),
    heatmap: heatmapOf(daily, today, heatmapDays),
    streak: streakOf(daily, today),
  }
}
