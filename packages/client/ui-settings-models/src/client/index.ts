/**
 * Models settings and product-onboarding plugin, browser half. It registers
 * the Models page plus the ordered preview-notice and official-DeepSeek
 * onboarding dialogs, whose UI shares this package's modal wrapper. The Host
 * settings and credential contracts stay behind their existing wire APIs.
 * Export discipline:
 * packages/client/AGENTS.md.
 */
import type {} from '@squidharness/squid-client-product-analytics/client'
import type { Context as ClientContext } from '@squidharness/cordis'
// Type-only: pulls the shell's SlotMap merge (the 'settings.section' entry).
import type {} from '@squidharness/squid-client-ui-settings/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@squidharness/squid-client-locale/client'
import type {} from '@squidharness/squid-client-ui-renderer/client'
// Type-only: pulls the ctx.remote merge and the forwarded-event key face
// (settings/credentials invalidations ride the allowlist) into this program.
import type { ModelCatalog } from '@squidharness/squid-api-remotes/client'
// Type-only: pulls the turn-error-actions slot.
import type {} from '@squidharness/squid-client-ui-chat/client'
import type { SettingsSearchRow } from '@squidharness/squid-client-ui-settings/client'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import { ProviderHealthStore } from './health-store.ts'
import { OpenProviderAction } from './OpenProviderAction.tsx'
import type { OpenProviderActionInjected } from './OpenProviderAction.tsx'
import { ModelsSection } from './ModelsSection.tsx'
import type { ModelsSectionInjected } from './ModelsSection.tsx'
import { DeepSeekOnboardingDialog } from './DeepSeekOnboardingDialog.tsx'
import type { DeepSeekOnboardingInjected } from './DeepSeekOnboardingDialog.tsx'
import { WelcomeNotice } from './WelcomeNotice.tsx'
import type { WelcomeNoticeInjected } from './WelcomeNotice.tsx'
import { WelcomeNoticeStore } from './welcome-store.ts'
import { ModelsSettingsStore } from './store.ts'
import { createModelsOperations } from './operations.ts'
import { createSettingsSchemaOperations } from './schema-operations.ts'
import { en, zh, type ModelsKey } from './locales.ts'
import { WELCOME_NOTICE_SETTINGS_NAMESPACE } from '../onboarding-copy.ts'
import { Config, ONBOARDING_CONFIG_GLOBAL } from '../onboarding-config.ts'

export type { ModelsSectionInjected, ModelsSectionProps } from './ModelsSection.tsx'
export type { ModelsFooterOwnerProps, ProviderCardExtrasOwnerProps } from './slot-contract.ts'
export type { ProviderHealthDot } from './health-store.ts'
export type { ModelsKey } from './locales.ts'

declare module '@squidharness/squid-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The Models page + product-onboarding copy. */
    'settings.models': ModelsKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'settings.models'

export type {
  ModelsSettingsState, ProviderDirectoryEntry, ProviderRow,
} from './store.ts'
export type { ModelDiscoveryOutcome, ModelsOperations, SettingsWriteOutcome } from './operations.ts'

/**
 * Refetch the page snapshot only after its first load: an unopened Models
 * page must not fetch on background invalidations.
 * @param controller - the page store.
 */
export function refreshIfLoaded(controller: ModelsSettingsStore): void {
  if (controller.store.getSnapshot().status === 'idle') return
  void controller.load()
}

/**
 * Required services (cordis fiber inject). The target slot is declared by
 * ui-settings' apply, whose activation order relative to this one is NOT
 * constrained; registration depends on each slot through `slots.inject()`.
 */
export const inject = [
  'slots', 'locale', 'remote', 'remote.credentials', 'remote.llm', 'remote.settings', 'remote.session',
  'remote.providerHealth', 'configForms', 'settingsSchema',
]

/**
 * The Settings search rows of the Models page: one per configured provider
 * card, anchored `provider:<route>`, from the last loaded snapshot.
 * @param controller - the page store.
 * @param keywords - localized extra terms every provider row answers to.
 * @returns the rows.
 */
export function providerSearchRows(controller: ModelsSettingsStore, keywords: readonly string[]): SettingsSearchRow[] {
  return controller.store.getSnapshot().rows
    .filter(row => row.configured)
    .map(row => ({
      anchor: `provider:${row.entry.provider}`,
      label: row.entry.displayName,
      keywords: [row.entry.provider, ...keywords],
    }))
}

/**
 * Register the Models section once the `settings.section` declaration is on
 * the ledger, wire its store to the connection, and keep it fresh on every
 * pushed invalidation (settings, credentials, or provider topology).
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  const page = globalThis as Partial<Record<typeof ONBOARDING_CONFIG_GLOBAL, unknown>>
  const payload = page[ONBOARDING_CONFIG_GLOBAL]
  const configured = Config(payload === undefined ? {} : payload)
  const credentialOnboarding = configured.credentialOnboarding && !('squidDesktop' in globalThis)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-settings-models: copy dictionaries')

  const schema = createSettingsSchemaOperations(ctx.settingsSchema)
  // Bound once here, where the Remote namespaces are declared in this plugin's
  // own `inject`; the cards receive callbacks and never a context.
  const operations = createModelsOperations(ctx)
  const controller = new ModelsSettingsStore(ctx, schema, ctx.configForms.describe())
  // Registration-time text (the nav label thunk) and the inject faces share
  // one bound translate; copy freshness rides the locale revision.
  const t = ctx.locale.bind(NS) as ModelsSectionInjected['t']
  const health = new ProviderHealthStore(operations)
  // The model counts on the cards; read once the page is shown and again on
  // every provider-topology change. The catalog is local registry data.
  const catalog = createSnapshotStore<ModelCatalog | null>(null)
  let catalogWanted = false
  const loadCatalog = (): void => {
    catalogWanted = true
    ctx.remote.session.modelCatalog().then((response) => {
      if (response.ok) catalog.set(response.value)
    }, () => { /* the cards show no model count; nothing else depends on it */ })
  }
  const injected = (): ModelsSectionInjected => {
    loadCatalog()
    return {
      controller,
      health,
      hooks: { snapshot: controller.store, health: health.store, catalog },
      operations,
      schema,
      t,
    }
  }
  const deepSeekOnboardingInjected = (): DeepSeekOnboardingInjected => ({
    automatic: credentialOnboarding,
    track: (name, attributes) => ctx.get('productAnalytics')?.track(name, attributes),
    controller,
    hooks: { models: controller.store },
    operations,
    schema,
    t,
  })
  // The scope's own memory mode is what keeps a remote browser process-local,
  // so the store needs no isLoopback branch of its own.
  const welcomeController = new WelcomeNoticeStore(ctx.configForms.get<Record<string, unknown>>(WELCOME_NOTICE_SETTINGS_NAMESPACE))
  const welcomeInjected = (): WelcomeNoticeInjected => ({
    controller: welcomeController,
    hooks: { welcome: welcomeController.store },
    t,
  })

  // Pushed invalidations converge every open surface without polling. The
  // configForms injection makes ui-settings activate first, and remote
  // dispatch preserves listener order; its listener therefore starts the
  // mirror refresh before this store joins that refresh. The welcome notice
  // follows its settings scope, so it needs no subscription here.
  ctx.effect(() => {
    const refreshModels = (): void => { refreshIfLoaded(controller) }
    const disposers = [
      ctx.remote.$on('settings/document-updated', () => { refreshModels() }),
      ctx.remote.$on('credentials/record-updated', refreshModels),
      ctx.remote.$on('credentials/reference-updated', refreshModels),
      ctx.remote.$on('llm/adapters-updated', () => {
        refreshModels()
        if (catalogWanted) loadCatalog()
      }),
      ctx.on('connection/reset', refreshModels),
    ]
    return () => {
      welcomeController.dispose()
      for (const dispose of disposers) dispose()
    }
  }, 'ui-settings-models: pushed invalidations')

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    group: 'ai',
    id: 'models',
    order: 10,
    label: () => t('nav'),
    attention: health.attention,
    search: () => providerSearchRows(controller, t('searchKeywords').split(',').map(word => word.trim())),
    inject: injected,
    children: {
      'settings.models.provider-card': { kind: 'keyed', scope: 'root' },
      'settings.models.top': { kind: 'list', scope: 'root' },
      'settings.models.footer': { kind: 'list', scope: 'root' },
    },
  }, ModelsSection))
  // Optional: without the Settings shell there is nowhere to open.
  ctx.inject(['settingsNavigation'], (scoped) => {
    const action = (): OpenProviderActionInjected => ({
      openProvider: (provider) => { scoped.settingsNavigation.open({ section: 'models', anchor: `provider:${provider}` }) },
      t,
    })
    scoped.slots.inject('conversation.chat.turn-error-actions', () => scoped.slots.register({
      name: 'conversation.chat.turn-error-actions',
      id: 'open-provider-settings',
      order: 20,
      inject: action,
    }, OpenProviderAction))
  })
  if (!('squidDesktop' in globalThis)) ctx.slots.inject('settings.onboarding', () => ctx.slots.register({
    name: 'settings.onboarding',
    id: 'welcome-notice',
    order: -100,
    inject: welcomeInjected,
  }, WelcomeNotice))
  ctx.slots.inject('settings.onboarding', () => ctx.slots.register({
    name: 'settings.onboarding',
    id: 'deepseek-official',
    children: { 'settings.models.sign-in': { kind: 'single', scope: 'root' } },
    order: 0,
    inject: deepSeekOnboardingInjected,
  }, DeepSeekOnboardingDialog))
}
