/**
 * Provider health on the Models page: the latest `providerHealth` check of
 * each route, kept in memory only. A check runs only when the user clicks
 * Test or Check all, so a reload clears every result and nothing is checked
 * on open, on a provider change, or on a timer. The `providerHealth`
 * namespace exists only while the Host mounts llm-health; until it attaches,
 * the page offers neither action.
 */

import type { RemoteResult } from '@anotherharness/ah-api-remotes/client'
import type { ObservableSnapshot } from '@anotherharness/ah-client-store'
import { createSnapshotStore } from '@anotherharness/ah-client-store'
import type { SnapshotStore } from '@anotherharness/ah-client-store'
import type { ProviderCheck, SiteIcon } from '@anotherharness/ah-llm-health/client'
import type { ModelsKey } from './locales.ts'
import type { ProviderHealthView } from './slot-contract.ts'

/** The `providerHealth` Remote calls the page makes, bound by the plugin body. */
export interface HealthOperations {
  /**
   * Check one route.
   * @param provider - registered route id.
   * @returns the check, or the Remote failure.
   */
  check(provider: string): Promise<RemoteResult<ProviderCheck>>
  /**
   * Check every registered non-virtual route.
   * @returns one check per route, or the Remote failure.
   */
  checkAll(): Promise<RemoteResult<ProviderCheck[]>>
  /**
   * Fetch the site icon of one route's endpoint origin.
   * @param provider - registered route id.
   * @returns the icon data URI, or the Remote failure.
   */
  siteIcon(provider: string): Promise<RemoteResult<SiteIcon>>
}

/** What the page knows about one route's health. */
export type HealthEntry =
  /** A check is running. */
  | { readonly kind: 'checking' }
  /** The latest check settled. */
  | { readonly kind: 'checked'; readonly check: ProviderCheck }
  /** The check could not be asked, for example because the connection dropped. */
  | { readonly kind: 'failed' }

/** The health snapshot. */
export interface HealthState {
  /** Whether the Host serves `providerHealth`, so Test and Check all can run. */
  readonly available: boolean
  /** Whether Check all is running. */
  readonly checkingAll: boolean
  /** The latest entry of each route checked since the page loaded. */
  readonly entries: ReadonlyMap<string, HealthEntry>
}

/** What one site-icon fetch answered. */
export type SiteIconOutcome =
  | { readonly kind: 'icon'; readonly icon: string }
  /** The failure's localized copy key. */
  | { readonly kind: 'failed'; readonly key: ModelsKey }

const SITE_ICON_ERRORS: Readonly<Record<string, ModelsKey>> = {
  'provider-icon/not-found': 'siteIconNotFound',
  'provider-icon/unsupported': 'siteIconUnsupported',
  'provider-icon/too-large': 'siteIconTooLarge',
  'provider-icon/unreachable': 'siteIconUnreachable',
}

/** In-memory provider health of one Models page. */
export class ProviderHealthStore {
  /** The snapshot the cards, the header, and the combo editor read. */
  readonly store: SnapshotStore<HealthState> = createSnapshotStore<HealthState>({
    available: false, checkingAll: false, entries: new Map(),
  })

  private readonly attentionStore = createSnapshotStore(false)
  private operations: HealthOperations | undefined

  /** True while some route's latest check was `auth`: the Models nav item's attention source. */
  get attention(): ObservableSnapshot<boolean> {
    return this.attentionStore
  }

  /**
   * Bind the Remote calls while the Host serves `providerHealth`.
   * @param operations - the bound calls.
   * @returns the disposer that withdraws them and forgets every result.
   */
  attach(operations: HealthOperations): () => void {
    this.operations = operations
    this.publish(state => ({ ...state, available: true }))
    return () => {
      if (this.operations !== operations) return
      this.operations = undefined
      this.publish(() => ({ available: false, checkingAll: false, entries: new Map() }))
    }
  }

  /**
   * Check one route on the user's click.
   * @param provider - registered route id.
   * @returns completion once the entry settled.
   */
  async check(provider: string): Promise<void> {
    const operations = this.operations
    if (operations === undefined) return
    this.setEntry(provider, { kind: 'checking' })
    let response: RemoteResult<ProviderCheck> | undefined
    try {
      response = await operations.check(provider)
    } catch (_error: unknown) {
      // A rejected call is a lost connection; the entry reports it like a refusal.
      response = undefined
    }
    if (this.operations !== operations) return
    this.setEntry(provider, response?.ok === true ? { kind: 'checked', check: response.value } : { kind: 'failed' })
  }

  /**
   * Check every route on the user's click. Each listed route shows as checking
   * until the Host answers for all of them.
   * @param providers - the routes the page shows, marked checking meanwhile.
   * @returns completion once every entry settled.
   */
  async checkAll(providers: readonly string[]): Promise<void> {
    const operations = this.operations
    if (operations === undefined || this.store.getSnapshot().checkingAll) return
    this.publish((state) => {
      const entries = new Map(state.entries)
      for (const provider of providers) entries.set(provider, { kind: 'checking' })
      return { ...state, checkingAll: true, entries }
    })
    let response: RemoteResult<ProviderCheck[]> | undefined
    try {
      response = await operations.checkAll()
    } catch (_error: unknown) {
      // A rejected call is a lost connection; every pending entry reports it.
      response = undefined
    }
    if (this.operations !== operations) return
    this.publish((state) => {
      const entries = new Map(state.entries)
      const settled = new Set<string>()
      if (response?.ok === true) {
        for (const check of response.value) {
          entries.set(check.provider, { kind: 'checked', check })
          settled.add(check.provider)
        }
      }
      for (const provider of providers) {
        if (settled.has(provider)) continue
        // The Host checks every registered route; one it did not answer for is not registered.
        if (response?.ok === true) entries.delete(provider)
        else entries.set(provider, { kind: 'failed' })
      }
      return { ...state, checkingAll: false, entries }
    })
  }

  /**
   * Fetch one route's site icon on the user's click.
   * @param provider - registered route id.
   * @returns the icon, or the failure's copy key.
   */
  async siteIcon(provider: string): Promise<SiteIconOutcome> {
    const operations = this.operations
    if (operations === undefined) return { kind: 'failed', key: 'siteIconUnreachable' }
    let response: RemoteResult<SiteIcon>
    try {
      response = await operations.siteIcon(provider)
    } catch (_error: unknown) {
      return { kind: 'failed', key: 'siteIconUnreachable' }
    }
    if (response.ok) return { kind: 'icon', icon: response.value.icon }
    return { kind: 'failed', key: SITE_ICON_ERRORS[response.error.code] ?? 'siteIconUnreachable' }
  }

  private setEntry(provider: string, entry: HealthEntry): void {
    this.publish((state) => {
      const entries = new Map(state.entries)
      entries.set(provider, entry)
      return { ...state, entries }
    })
  }

  private publish(next: (state: HealthState) => HealthState): void {
    const state = next(this.store.getSnapshot())
    this.store.set(state)
    const attention = [...state.entries.values()]
      .some(entry => entry.kind === 'checked' && entry.check.result.kind === 'auth')
    if (this.attentionStore.getSnapshot() !== attention) this.attentionStore.set(attention)
  }
}

/** Copy and formatting the health text needs. */
export interface HealthCopy {
  /** Models page copy with `{name}` placeholders filled by {@link fill}. */
  t: (key: ModelsKey) => string
  /** Format a Host epoch-milliseconds instant as a local time of day. */
  formatTime: (at: number) => string
}

/** Replace `{name}` placeholders in a localized template. */
function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/gu, (whole, name: string) => values[name] ?? whole)
}

/**
 * The dot and status line one entry shows, as llm/0004 lists them.
 * @param entry - the route's latest entry.
 * @param copy - localized copy and the time formatter.
 * @returns the view the card and the combo editor render.
 */
export function healthView(entry: HealthEntry, copy: HealthCopy): ProviderHealthView {
  const { t } = copy
  if (entry.kind === 'checking') return { state: 'ongoing', label: t('healthChecking') }
  if (entry.kind === 'failed') return { state: 'error', label: t('healthFailed') }
  const { check } = entry
  const result = check.result
  switch (result.kind) {
    case 'ok': {
      const parts = [t('healthOk'), fill(t('healthLatency'), { ms: String(result.latencyMs) })]
      if (result.modelCount !== undefined) parts.push(fill(t('healthModels'), { count: String(result.modelCount) }))
      if (!result.keyVerified) parts.push(t('healthKeyNotVerified'))
      return { state: 'done', label: parts.join(' · ') }
    }
    case 'auth':
      return {
        state: 'error',
        label: result.status === undefined ? t('healthNoKey') : fill(t('healthKeyRejected'), { status: String(result.status) }),
      }
    case 'rate-limited':
      return {
        state: 'warning',
        label: result.retryAfterMs === undefined
          ? t('healthRateLimited')
          : fill(t('healthRateLimitedUntil'), { time: copy.formatTime(check.checkedAt + result.retryAfterMs) }),
      }
    case 'unreachable':
      return { state: 'error', label: result.timedOut ? t('healthTimedOut') : t('healthUnreachable') }
    case 'unverifiable':
      return { state: 'warning', label: t('healthUnverifiable') }
    case 'error':
      return { state: 'error', label: fill(t('healthError'), { status: String(result.status) }) }
  }
}
