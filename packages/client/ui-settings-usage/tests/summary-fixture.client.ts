/** Synthetic usage summaries for the section's specs; no figure comes from a real machine. */

import type { UsageHeatmapDay, UsageModelRow, UsageSummary, UsageTotals } from '@squidharness/squid-session-usage/client'

/**
 * Counters with every field zero unless overridden.
 * @param overrides - fields to set.
 * @returns a full counter record.
 */
export function totals(overrides: Partial<UsageTotals> = {}): UsageTotals {
  return {
    requests: 0, unmeasured: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0,
    cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, reasoningRequests: 0,
    ttftMs: 0, ttftSteps: 0, decodeMs: 0, decodeTokens: 0, ...overrides,
  }
}

/**
 * A model row.
 * @param overrides - route, kind, and counters to set.
 * @returns a chat row for `acme / fast-1` unless overridden.
 */
export function modelRow(overrides: Partial<UsageModelRow> = {}): UsageModelRow {
  return { provider: 'acme', model: 'fast-1', kind: 'chat', ...totals(), ...overrides }
}

/**
 * A row without a route, shown as an unknown model.
 * @param overrides - counters to set.
 * @returns a chat row with no provider or model.
 */
export function unroutedRow(overrides: Partial<UsageTotals> = {}): UsageModelRow {
  return { kind: 'chat', ...totals(), ...overrides }
}

/**
 * Eighty-four days ending 2026-03-29 (a Sunday), idle unless listed.
 * @param active - level and total by date.
 * @returns the heatmap in date order.
 */
export function heatmap(active: Record<string, [UsageHeatmapDay['level'], number]> = {}): UsageHeatmapDay[] {
  const days: UsageHeatmapDay[] = []
  const end = Date.UTC(2026, 2, 29)
  for (let offset = 83; offset >= 0; offset -= 1) {
    const date = new Date(end - offset * 86_400_000).toISOString().slice(0, 10)
    const [level, totalTokens] = active[date] ?? [0, 0]
    days.push({ date, level, totalTokens })
  }
  return days
}

/**
 * A summary with no usage unless overridden.
 * @param overrides - summary fields to set.
 * @returns a full summary.
 */
export function summary(overrides: Partial<UsageSummary> = {}): UsageSummary {
  return {
    today: totals(), week: totals(), allTime: totals(), periodTotals: totals(), models: [], heatmap: heatmap(),
    streak: { current: 0, best: 0 }, index: { sessions: 0, pending: 0, failed: 0 }, ...overrides,
  }
}
