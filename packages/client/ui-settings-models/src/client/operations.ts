/**
 * The Host reads and writes the Models cards perform, as callbacks built in the
 * plugin body. Cards receive these instead of a context: the outcomes name what
 * a card renders — a stored view, a stale revision, a refusal message — so the
 * failure codes and Remote namespaces stay in the apply world.
 */

import type { Context as ClientContext } from '@squidharness/cordis'
import type {
  CredentialInfo, LlmDiscoveredModel, LlmModelDiscoveryRequest,
  SettingsNamespaceView, SettingsPathOpView,
} from '@squidharness/squid-api-remotes/client'
import type { ProviderCheck } from '@squidharness/squid-llm-health/client'

/** What one namespace write answered. */
export type SettingsWriteOutcome =
  /** Committed; the view carries the stored user subtree and the new revision. */
  | { readonly kind: 'written'; readonly view: SettingsNamespaceView }
  /**
   * The stored revision moved after the card read it, so the draft is stale.
   * The message stays for callers that report the Host diagnostic as it is.
   */
  | { readonly kind: 'conflict'; readonly message: string }
  /** Any other refusal, with the Host's own diagnostic. */
  | { readonly kind: 'refused'; readonly message: string }

/** What one endpoint interrogation answered. */
export type ModelDiscoveryOutcome =
  /** The candidates the provider disclosed, in its own order. */
  | { readonly kind: 'found'; readonly models: readonly LlmDiscoveredModel[] }
  /**
   * The interrogation was refused, with the Host's own diagnostic and the
   * HTTP status the endpoint answered with, when it answered.
   */
  | { readonly kind: 'refused'; readonly message: string; readonly status?: number }

/** What one provider check answered. */
export type HealthCheckOutcome =
  /** The checks the Host settled, one per route. */
  | { readonly kind: 'checked'; readonly checks: readonly ProviderCheck[] }
  /** The Host refused the check, with its own diagnostic. */
  | { readonly kind: 'refused'; readonly message: string }

/** Why a site icon could not be fetched; each names its own localized message. */
export type SiteIconFailure = 'not-found' | 'unsupported' | 'too-large' | 'unreachable' | 'other'

/** What one site-icon fetch answered. */
export type SiteIconOutcome =
  /** The icon as a data URI, which the page stores through the provider's form. */
  | { readonly kind: 'icon'; readonly icon: string }
  /** The fetch failed; nothing was stored. */
  | { readonly kind: 'failed'; readonly reason: SiteIconFailure }

const SITE_ICON_FAILURES: Readonly<Record<string, SiteIconFailure>> = {
  'provider-icon/not-found': 'not-found',
  'provider-icon/unsupported': 'unsupported',
  'provider-icon/too-large': 'too-large',
  'provider-icon/unreachable': 'unreachable',
}

/** The Host operations the Models page and its cards invoke. */
export interface ModelsOperations {
  /**
   * Read one credential reference's state.
   * @param ref - credential reference name.
   * @returns the state, or undefined when the reference is unknown or the read was refused.
   */
  describeCredential(ref: string): Promise<CredentialInfo | undefined>
  /**
   * Store one credential literal under its reference.
   * @param ref - credential reference name.
   * @param value - the literal to store.
   * @returns the refusal message, or undefined once stored.
   */
  storeCredential(ref: string, value: string): Promise<string | undefined>
  /**
   * Remove one credential reference (idempotent).
   * @param ref - credential reference name.
   * @returns the refusal message, or undefined once removed.
   */
  removeCredential(ref: string): Promise<string | undefined>
  /**
   * Apply path operations to one settings namespace.
   * @param ns - settings namespace identity.
   * @param ops - ordered path operations against the stored section, as the
   * wire takes them (the Remote signature owns the array).
   * @param expectedRevision - revision the draft was opened at, or undefined to write unfenced.
   * @returns the write outcome the card renders from.
   */
  writeSettings(
    ns: string,
    ops: SettingsPathOpView[],
    expectedRevision: number | undefined,
  ): Promise<SettingsWriteOutcome>
  /**
   * Ask a provider endpoint what models it serves.
   * @param settingsNs - namespace whose adapter family answers.
   * @param request - endpoint facts as the form currently shows them.
   * @returns the candidates, or the refusal.
   */
  discoverModels(settingsNs: string, request: LlmModelDiscoveryRequest): Promise<ModelDiscoveryOutcome>
  /**
   * Check one provider route with its stored credential (spec llm/0004); sent
   * only on the user's Test or Connect.
   * @param provider - registered provider route.
   * @returns the route's check, or the refusal.
   */
  checkProvider(provider: string): Promise<HealthCheckOutcome>
  /**
   * Check every registered provider route; sent only on the user's Check all.
   * @returns one check per route, or the refusal.
   */
  checkAllProviders(): Promise<HealthCheckOutcome>
  /**
   * Fetch the site icon of one route's own origin; sent only on the user's click.
   * @param provider - registered provider route.
   * @returns the icon, or why none could be fetched.
   */
  siteIcon(provider: string): Promise<SiteIconOutcome>
}

/**
 * Bind the page's Host operations to the plugin's own Remote namespaces.
 * @param ctx - the page plugin's context, which declares `remote.credentials`,
 * `remote.llm`, and `remote.settings` in its own `inject`.
 * @returns the callbacks the section and its cards are injected with.
 */
export function createModelsOperations(ctx: ClientContext): ModelsOperations {
  return {
    describeCredential: async (ref) => {
      const response = await ctx.remote.credentials.describe([ref])
      return response.ok ? response.value[ref] : undefined
    },
    storeCredential: async (ref, value) => {
      const response = await ctx.remote.credentials.set(ref, value)
      return response.ok ? undefined : response.error.message
    },
    removeCredential: async (ref) => {
      const response = await ctx.remote.credentials.unset(ref)
      return response.ok ? undefined : response.error.message
    },
    writeSettings: async (ns, ops, expectedRevision) => {
      const response = await ctx.remote.settings.mutate(ns, ops, expectedRevision)
      if (response.ok) return { kind: 'written', view: response.value }
      const { code, message } = response.error
      return code === 'settings/conflict' ? { kind: 'conflict', message } : { kind: 'refused', message }
    },
    discoverModels: async (settingsNs, request) => {
      const response = await ctx.remote.llm.discoverModels(settingsNs, request)
      if (response.ok) return { kind: 'found', models: response.value }
      const { error } = response
      const status = error.code === 'llm/model-discovery-rejected' ? error.details.status : undefined
      return { kind: 'refused', message: error.message, ...status === undefined ? {} : { status } }
    },
    checkProvider: async (provider) => {
      const response = await ctx.remote.providerHealth.check({ provider })
      return response.ok
        ? { kind: 'checked', checks: [response.value] }
        : { kind: 'refused', message: response.error.message }
    },
    checkAllProviders: async () => {
      const response = await ctx.remote.providerHealth.checkAll({})
      return response.ok
        ? { kind: 'checked', checks: response.value }
        : { kind: 'refused', message: response.error.message }
    },
    siteIcon: async (provider) => {
      const response = await ctx.remote.providerHealth.siteIcon({ provider })
      if (response.ok) return { kind: 'icon', icon: response.value.icon }
      return { kind: 'failed', reason: SITE_ICON_FAILURES[response.error.code] ?? 'other' }
    },
  }
}
