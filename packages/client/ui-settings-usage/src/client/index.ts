/**
 * The Usage settings section, browser half: local token totals, the daily
 * heatmap, streaks, and per-model efficiency read from the Host `usage`
 * Remote namespace for a chosen period. The plugin injects `remote.usage`, so
 * it activates only while the Host serves that namespace, and a composition
 * without `@squidharness/squid-session-usage` shows no Usage section. Model
 * rows link to their provider's card on the Models page through
 * `settingsNavigation` while `llm.listProviders` lists the route.
 */

import type { Context as ClientContext } from '@squidharness/cordis'
// Type-only: the locale plugin's Context merge (ctx.locale).
import type {} from '@squidharness/squid-client-locale/client'
// Type-only: the shell's SlotMap merge (the 'settings.section' entry).
import type {} from '@squidharness/squid-client-ui-settings/client'
import type {} from '@squidharness/squid-client-ui-renderer/client'
// Type-only: the ctx.remote merge and the forwarded-event face (usage/updated).
import type {} from '@squidharness/squid-api-remotes/client'
// Type-only: the 'connection/reset' event.
import type {} from '@squidharness/squid-client-connection/client'
import { UsageSection } from './UsageSection.tsx'
import { UsageController } from './usage-controller.ts'
import { en, zh, type UsageSettingsLocaleKey } from './locales.ts'

export type { UsageSectionProps } from './UsageSection.tsx'
export type {
  UsageEfficiency, UsageProviderRoute, UsageSectionFace, UsageSectionState, UsageSource,
} from './usage-controller.ts'
export type { UsageSettingsLocaleKey } from './locales.ts'

declare module '@squidharness/squid-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Usage settings section copy. */
    'settings.usage': UsageSettingsLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'settings.usage'

/** Required services (cordis fiber inject). */
export const inject = ['slots', 'locale', 'remote', 'remote.usage', 'remote.llm']

/**
 * Register the Usage section after Agent presets and refetch on pushed invalidations.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-settings-usage: dictionaries')
  const controller = new UsageController({
    summary: request => ctx.remote.usage.summary(request),
    providers: () => ctx.remote.llm.listProviders(),
    timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    now: () => Date.now(),
  }, (provider) => {
    // The Settings shell provides the service; without a shell there is no page to open.
    ctx.get('settingsNavigation')?.open({ section: 'models', anchor: `provider:${provider}` })
  })
  ctx.effect(() => {
    const invalidate = (): void => { controller.invalidate() }
    const disposers = [
      ctx.remote.$on('usage/updated', invalidate),
      ctx.remote.$on('llm/adapters-updated', invalidate),
      ctx.on('connection/reset', invalidate),
    ]
    return () => {
      controller.dispose()
      for (const dispose of disposers) dispose()
    }
  }, 'ui-settings-usage: pushed invalidations')
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    group: 'data',
    id: 'usage',
    order: 30,
    label: () => t('nav'),
    search: () => [
      { anchor: 'activity', label: t('activity') },
      { anchor: 'models', label: t('models') },
    ],
    locale: NS,
    inject: () => controller.inject(),
  }, UsageSection))
}
