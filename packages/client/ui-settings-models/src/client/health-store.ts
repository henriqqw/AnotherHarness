/**
 * Provider health results for the Models page (spec llm/0004): the latest
 * check per route, kept in memory for the page's lifetime and never
 * persisted. A check runs only when the user asks for it (Test, Check all, or
 * Connect); nothing here starts one on its own.
 */

import type { ProviderCheck, ProviderCheckResult } from '@squidharness/squid-llm-health/client'
import type { ObservableSnapshot, SnapshotStore } from '@squidharness/squid-client-store'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import type { HealthCheckOutcome, ModelsOperations } from './operations.ts'

/** One route's latest health fact. */
export type ProviderHealthEntry =
  /** A check is in flight. */
  | { readonly status: 'checking' }
  /** The Host settled a check. */
  | { readonly status: 'checked'; readonly check: ProviderCheck }
  /** The Host refused the check, with its diagnostic. */
  | { readonly status: 'failed'; readonly message: string }

/** Health facts of every route the user checked. */
export interface ProviderHealthState {
  /** Whether Check all is in flight. */
  checkingAll: boolean
  /** Latest fact per route id. */
  results: Readonly<Record<string, ProviderHealthEntry>>
}

/**
 * The dot one route shows: its check result kind, `checking` while a check
 * runs, or `failed` when the Host refused to check it.
 */
export type ProviderHealthDot = ProviderCheckResult['kind'] | 'checking' | 'failed'

/**
 * The dot of one health fact.
 * @param entry - the route's latest fact.
 * @returns the dot it shows.
 */
export function healthDot(entry: ProviderHealthEntry): ProviderHealthDot {
  switch (entry.status) {
    case 'checking': return 'checking'
    case 'checked': return entry.check.result.kind
    case 'failed': return 'failed'
  }
}

/**
 * Every checked route's dot, for the combo editor and other Models areas.
 * @param state - the health snapshot.
 * @returns dots by route id.
 */
export function healthDots(state: ProviderHealthState): Record<string, ProviderHealthDot> {
  return Object.fromEntries(Object.entries(state.results).map(([provider, entry]) => [provider, healthDot(entry)]))
}

/** The Models page's health results and the checks that fill them. */
export class ProviderHealthStore {
  /** Latest health facts. */
  readonly store: SnapshotStore<ProviderHealthState> = createSnapshotStore<ProviderHealthState>({ checkingAll: false, results: {} })
  private readonly attentionStore = createSnapshotStore(false)

  /** @param operations - the page's Host operations. */
  constructor(private readonly operations: Pick<ModelsOperations, 'checkProvider' | 'checkAllProviders'>) {}

  /** Whether some route's latest check found its key rejected or missing; drives the nav attention dot. */
  get attention(): ObservableSnapshot<boolean> {
    return this.attentionStore
  }

  /**
   * Check one route and record its result.
   * @param provider - the route to check.
   * @returns resolution once the result is recorded.
   */
  async check(provider: string): Promise<void> {
    this.record({ [provider]: { status: 'checking' } })
    const outcome = await this.operations.checkProvider(provider)
    this.settle(outcome, [provider])
  }

  /**
   * Check every registered route and record the results.
   * @param providers - routes the page shows, marked as checking meanwhile.
   * @returns resolution once the results are recorded.
   */
  async checkAll(providers: readonly string[]): Promise<void> {
    if (this.store.getSnapshot().checkingAll) return
    this.store.update((state) => { state.checkingAll = true })
    this.record(Object.fromEntries(providers.map(provider => [provider, { status: 'checking' } as const])))
    const outcome = await this.operations.checkAllProviders()
    this.store.update((state) => { state.checkingAll = false })
    this.settle(outcome, providers)
  }

  /** Record each settled check, or mark every asked route failed on a refusal. */
  private settle(outcome: HealthCheckOutcome, asked: readonly string[]): void {
    if (outcome.kind === 'refused') {
      this.record(Object.fromEntries(asked.map(provider => [provider, { status: 'failed', message: outcome.message } as const])))
      return
    }
    const settled: Record<string, ProviderHealthEntry> = {}
    for (const check of outcome.checks) settled[check.provider] = { status: 'checked', check }
    // A route the Host does not check (virtual, or gone since the page loaded) drops its mark.
    const unchecked = asked.filter(provider => !outcome.checks.some(check => check.provider === provider))
    this.record(settled, unchecked)
  }

  private record(next: Readonly<Record<string, ProviderHealthEntry>>, forget: readonly string[] = []): void {
    this.store.update((state) => {
      state.results = Object.fromEntries(Object.entries({ ...state.results, ...next })
        .filter(([provider]) => !forget.includes(provider)))
    })
    const results = this.store.getSnapshot().results
    this.attentionStore.set(Object.values(results).some(entry => entry.status === 'checked' && entry.check.result.kind === 'auth'))
  }
}
