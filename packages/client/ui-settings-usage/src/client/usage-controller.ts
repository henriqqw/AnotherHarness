/** The Usage section's data: one summary fetch at a time, and the ratios the Host leaves to the client. */

import { createSnapshotStore, type SnapshotStore } from '@squidharness/squid-client-store'
import { formatCacheHitPercent } from '@squidharness/squid-client-ui-primitives'
import type { RemoteResult } from '@squidharness/squid-api-remotes/client'
import type { UsageSummary, UsageSummaryRequest, UsageTotals } from '@squidharness/squid-session-usage/client'

/** What the section renders. */
export interface UsageSectionState {
  /** Latest summary the Host returned; `null` until the first one lands. */
  summary: UsageSummary | null
  /** Whether the latest fetch failed; an earlier summary stays shown. */
  failed: boolean
}

/** The Host face and clock the controller reads. */
export interface UsageSource {
  /**
   * Ask the Host for a summary.
   * @param request - the browser's time zone and current instant.
   * @returns the Remote result.
   */
  summary(request: UsageSummaryRequest): Promise<RemoteResult<UsageSummary>>
  /** @returns the browser's IANA time zone. */
  timeZone(): string
  /** @returns the current epoch milliseconds. */
  now(): number
}

/** The registration-side face the section's slot entry injects. */
export interface UsageSectionFace {
  hooks: {
    /** Section snapshot bound by the renderer as useUsageSection. */
    usageSection: SnapshotStore<UsageSectionState>
  }
  /** Fetch a fresh summary; the section calls it when it opens and on retry. */
  load: () => void
}

/** Ratios derived from one scope's counters; `null` reads as "not measured". */
export interface UsageEfficiency {
  /** Cache read ÷ (input + cache read), as percent text. */
  cacheHitPercent: string | null
  /** Decode output tokens ÷ decode seconds. */
  tokensPerSecond: number | null
  /** Mean milliseconds from step start to first token. */
  ttftMs: number | null
}

/**
 * Derive cache hit, output speed, and time to first token from summed counters.
 * @param totals - the counters of the shown scope.
 * @returns each ratio, or `null` where its denominator is zero.
 */
export function usageEfficiency(totals: UsageTotals): UsageEfficiency {
  return {
    cacheHitPercent: formatCacheHitPercent(totals.cacheReadTokens, totals.inputTokens + totals.cacheReadTokens),
    tokensPerSecond: totals.decodeMs > 0 ? totals.decodeTokens / (totals.decodeMs / 1000) : null,
    ttftMs: totals.ttftSteps > 0 ? totals.ttftMs / totals.ttftSteps : null,
  }
}

/**
 * Fetches summaries with at most one request in flight and one queued. Pushed
 * invalidations refetch only after the section first loaded, so nothing asks
 * the Host to index before the user opens the section.
 */
export class UsageController {
  private readonly store = createSnapshotStore<UsageSectionState>({ summary: null, failed: false })
  private started = false
  private running = false
  private queued = false
  private disposed = false
  private readonly loadAction = (): void => { this.load() }

  /** @param source - the Host face and clock. */
  constructor(private readonly source: UsageSource) {}

  /** Fetch now, or queue one fetch behind the running one. */
  load(): void {
    this.started = true
    this.refresh()
  }

  /** Refetch after a pushed invalidation, once the section has loaded. */
  invalidate(): void {
    if (this.started) this.refresh()
  }

  /**
   * Build the face the section's slot registration injects.
   * @returns the section's snapshot and its load action.
   */
  inject(): UsageSectionFace {
    return { hooks: { usageSection: this.store }, load: this.loadAction }
  }

  /** Stop publishing; a fetch in flight is dropped when it lands. */
  dispose(): void {
    this.disposed = true
  }

  private refresh(): void {
    if (this.disposed) return
    if (this.running) {
      this.queued = true
      return
    }
    this.running = true
    void this.run()
  }

  private async run(): Promise<void> {
    do {
      this.queued = false
      const result = await this.fetch()
      if (this.disposed) return
      const previous = this.store.getSnapshot().summary
      this.store.set(result?.ok === true
        ? { summary: result.value, failed: false }
        : { summary: previous, failed: true })
    } while (this.refetchQueued())
    this.running = false
  }

  /** Read through a method: the fetch awaited above may have queued a refetch. */
  private refetchQueued(): boolean {
    return this.queued
  }

  private async fetch(): Promise<RemoteResult<UsageSummary> | undefined> {
    try {
      return await this.source.summary({ timeZone: this.source.timeZone(), asOf: this.source.now() })
    } catch {
      // A transport rejection reads like a failed result: the section keeps
      // the last summary and offers a retry.
      return undefined
    }
  }
}
