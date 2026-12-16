/**
 * Pure types of the session-usage domain: the `usage` Remote request and
 * summary fields and the `usage/updated` Host event. Free of host-side value
 * imports, so `./types` serves Host consumers and `./client` serves client
 * aggregates from one declaration.
 *
 * @module @anotherharness/ah-session-usage/types
 */

/** Summed usage counters of one scope; ratios are derived by the reader. */
export interface UsageTotals {
  /** Provider-reported attempts whose usage sample passed validation. */
  requests: number
  /** Attempts that settled without a valid usage sample. */
  unmeasured: number
  /** Uncached prompt input tokens. */
  inputTokens: number
  outputTokens: number
  /** Exact prompt plus output tokens. */
  totalTokens: number
  /** Prompt tokens served from the provider cache; an unreported bucket counts as 0. */
  cacheReadTokens: number
  /** Prompt tokens written to the provider cache; an unreported bucket counts as 0. */
  cacheWriteTokens: number
  /** Output subset, summed over the requests that reported it. */
  reasoningTokens: number
  /** Requests that reported reasoning tokens. */
  reasoningRequests: number
  /** Summed `step/start` → first token latency over `ttftSteps`, ms. */
  ttftMs: number
  /** Steps with a recorded first token. */
  ttftSteps: number
  /** Summed first token → assistant message time over steps that reported output tokens, ms. */
  decodeMs: number
  /** Output tokens of the same decode-timed steps. */
  decodeTokens: number
}

/** Whether a row counts agent-loop model calls or compaction summaries. */
export type UsageKind = 'chat' | 'compaction'

/** One provider and model row; `provider` and `model` are absent when no route was logged. */
export interface UsageModelRow extends UsageTotals {
  kind: UsageKind
  provider?: string
  model?: string
}

/** Heatmap intensity: 0 for a day without usage, 1–4 by quartile of the window's active days. */
export type UsageHeatmapLevel = 0 | 1 | 2 | 3 | 4

/** One local day of the heatmap. */
export interface UsageHeatmapDay {
  /** Local date as `YYYY-MM-DD`. */
  date: string
  totalTokens: number
  level: UsageHeatmapLevel
}

/** Consecutive active days (total tokens > 0). */
export interface UsageStreak {
  /** Run ending today, or yesterday while today has no usage yet. */
  current: number
  /** Longest run in the whole history. */
  best: number
}

/** Coverage of the stored usage index. */
export interface UsageIndexState {
  /** Sessions the summary listed. */
  sessions: number
  /** Sessions without a usage index yet; indexing reads them in the background. */
  pending: number
  /** Sessions whose log could not be read. */
  failed: number
}

/** Window of the period totals and model rows: the last 7, 30, or 84 local days ending today, or every day. */
export type UsagePeriod = '7d' | '30d' | '84d' | 'all'

/** The `usage.summary` request. */
export interface UsageSummaryRequest {
  /** IANA time zone that `Intl.DateTimeFormat` accepts; days are local to it. */
  timeZone: string
  /** The client's current epoch milliseconds; "today" is its local date. */
  asOf: number
  /** Window of `periodTotals` and `models`; `'84d'` when absent. */
  period?: UsagePeriod
}

/** Usage aggregated across every local Session. */
export interface UsageSummary {
  today: UsageTotals
  /** Monday 00:00 local through today. */
  week: UsageTotals
  allTime: UsageTotals
  /** Totals of the requested period. */
  periodTotals: UsageTotals
  /** Rows of the requested period, ordered by total tokens, descending. */
  models: UsageModelRow[]
  /** Consecutive local days ending today, oldest first. */
  heatmap: UsageHeatmapDay[]
  streak: UsageStreak
  index: UsageIndexState
}

declare module '@anotherharness/cordis' {
  interface Events {
    /**
     * Usage that a summary aggregates changed; clients refetch the summary.
     * @mode emit
     */
    'usage/updated'(): void
  }
}
