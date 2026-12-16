/**
 * The Usage section's data: one summary fetch at a time for the chosen
 * period, the configured provider routes, and the ratios the Host leaves to
 * the client.
 */

import { createSnapshotStore, type SnapshotStore } from '@squidharness/squid-client-store'
import { formatCacheHitPercent } from '@squidharness/squid-client-ui-primitives'
import type { RemoteResult } from '@squidharness/squid-api-remotes/client'
import type { UsagePeriod, UsageSummary, UsageSummaryRequest, UsageTotals } from '@squidharness/squid-session-usage/client'

/** The period the section opens on. */
export const DEFAULT_USAGE_PERIOD: UsagePeriod = '84d'

/** What the section renders. */
export interface UsageSectionState {
  /** Latest summary the Host returned; `null` until the first one lands. */
  summary: UsageSummary | null
  /** Whether the latest fetch failed; an earlier summary stays shown. */
  failed: boolean
  /** Period of the totals and model rows the section asks for. */
  period: UsagePeriod
  /** Provider routes the Host serves, so a model row links to its provider's card; empty until listed. */
  providers: ReadonlySet<string>
}

/** One provider route as `llm.listProviders` describes it. */
export interface UsageProviderRoute {
  /** Route id, the provider a usage row names. */
  id: string
  /** Present on a route that forwards to other routes and has no card of its own. */
  virtual?: true
}

/** The Host face and clock the controller reads. */
export interface UsageSource {
  /**
   * Ask the Host for a summary.
   * @param request - the browser's time zone, current instant, and the period.
   * @returns the Remote result.
   */
  summary(request: UsageSummaryRequest): Promise<RemoteResult<UsageSummary>>
  /**
   * List the provider routes the Host serves; a local read that contacts no provider.
   * @returns the Remote result.
   */
  providers(): Promise<RemoteResult<readonly UsageProviderRoute[]>>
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
  /**
   * Show another period: the totals and model rows refetch for it.
   * @param period - the chosen period.
   */
  setPeriod: (period: UsagePeriod) => void
  /**
   * Open the Models page at one provider's card.
   * @param provider - the provider route.
   */
  openProvider: (provider: string) => void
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
  private readonly store = createSnapshotStore<UsageSectionState>({
    summary: null, failed: false, period: DEFAULT_USAGE_PERIOD, providers: new Set(),
  })
  private started = false
  private running = false
  private queued = false
  private disposed = false
  private readonly loadAction = (): void => { this.load() }
  private readonly periodAction = (period: UsagePeriod): void => { this.setPeriod(period) }

  /**
   * @param source - the Host face and clock.
   * @param openProvider - opens the Models page at one provider's card.
   */
  constructor(private readonly source: UsageSource, private readonly openProvider: (provider: string) => void) {}

  /** Fetch now, or queue one fetch behind the running one. */
  load(): void {
    this.started = true
    this.refresh()
  }

  /**
   * Show another period and fetch its summary.
   * @param period - the chosen period.
   */
  setPeriod(period: UsagePeriod): void {
    const state = this.store.getSnapshot()
    if (state.period === period) return
    this.store.set({ ...state, period })
    this.load()
  }

  /** Refetch after a pushed invalidation, once the section has loaded. */
  invalidate(): void {
    if (this.started) this.refresh()
  }

  /**
   * Build the face the section's slot registration injects.
   * @returns the section's snapshot and its actions.
   */
  inject(): UsageSectionFace {
    return { hooks: { usageSection: this.store }, load: this.loadAction, setPeriod: this.periodAction, openProvider: this.openProvider }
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
      const period = this.store.getSnapshot().period
      const [result, routes] = await Promise.all([this.fetch(period), this.routes()])
      if (this.disposed) return
      const previous = this.store.getSnapshot()
      this.store.set({
        ...previous,
        ...result?.ok === true ? { summary: result.value, failed: false } : { failed: true },
        ...routes?.ok === true ? { providers: new Set(routes.value.filter(route => route.virtual !== true).map(route => route.id)) } : {},
      })
    } while (this.refetchQueued())
    this.running = false
  }

  /** Read through a method: the fetch awaited above may have queued a refetch. */
  private refetchQueued(): boolean {
    return this.queued
  }

  private async fetch(period: UsagePeriod): Promise<RemoteResult<UsageSummary> | undefined> {
    try {
      return await this.source.summary({ timeZone: this.source.timeZone(), asOf: this.source.now(), period })
    } catch {
      // A transport rejection reads like a failed result: the section keeps
      // the last summary and offers a retry.
      return undefined
    }
  }

  private async routes(): Promise<RemoteResult<readonly UsageProviderRoute[]> | undefined> {
    try {
      return await this.source.providers()
    } catch {
      // Without the route list no row links to a provider; the figures still show.
      return undefined
    }
  }
}
