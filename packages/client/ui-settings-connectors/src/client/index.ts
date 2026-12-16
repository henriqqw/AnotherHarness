/**
 * The Connectors settings section, browser half: a card per connector the
 * agent can use from the chat, GitHub first. The card reads and changes the
 * GitHub CLI sign-in through the Host `githubConnector` Remote namespace; the
 * plugin injects `remote.githubConnector`, so a composition without
 * `@squidharness/squid-api-github-connector` shows no Connectors page. The
 * same card is the GitHub entry of the Plugins page. Nothing runs `gh` on the
 * Host until one of the two pages opens.
 */

import type { Context as ClientContext } from '@squidharness/cordis'
// Type-only: the locale plugin's Context merge (ctx.locale).
import type {} from '@squidharness/squid-client-locale/client'
// Type-only: the shell's SlotMap merge (the 'settings.section' entry).
import type {} from '@squidharness/squid-client-ui-settings/client'
// Type-only: the Plugins page's SlotMap merge (the 'plugins.item' entry).
import type {} from '@squidharness/squid-client-ui-plugin-manager/client'
import type {} from '@squidharness/squid-client-ui-renderer/client'
// Type-only: the ctx.remote merge and the forwarded-event face (github-connector/changed).
import type {} from '@squidharness/squid-api-remotes/client'
// Type-only: the 'connection/reset' event.
import type {} from '@squidharness/squid-client-connection/client'
import { ConnectorsSection, GitHubPluginItem } from './ConnectorsSection.tsx'
import { GITHUB_ANCHOR } from './GitHubCard.tsx'
import { GitHubConnectorController } from './github-controller.ts'
import { en, zh, type ConnectorsSettingsLocaleKey } from './locales.ts'

export type { ConnectorsSectionProps, GitHubPluginItemProps } from './ConnectorsSection.tsx'
export type { GitHubCardProps } from './GitHubCard.tsx'
export type {
  GitHubActionError, GitHubConnectorFace, GitHubConnectorSource, GitHubConnectorState, GitHubLoginState,
} from './github-controller.ts'
export type { ConnectorsSettingsLocaleKey } from './locales.ts'

declare module '@squidharness/squid-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Connectors settings section copy. */
    'settings.connectors': ConnectorsSettingsLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'settings.connectors'

/** Required services (cordis fiber inject). */
export const inject = ['slots', 'locale', 'remote', 'remote.githubConnector']

/**
 * Register the Connectors section after Plugins and the GitHub entry of the
 * Plugins page, and reread the status on pushed changes.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-settings-connectors: dictionaries')
  const controller = new GitHubConnectorController({
    status: () => ctx.remote.githubConnector.status(),
    connectWithToken: token => ctx.remote.githubConnector.connectWithToken(token),
    disconnect: () => ctx.remote.githubConnector.disconnect(),
    browserLogin: signal => ctx.remote.githubConnector.beginBrowserLogin(signal),
  })
  ctx.effect(() => {
    const invalidate = (): void => { controller.invalidate() }
    const disposers = [
      ctx.remote.$on('github-connector/changed', invalidate),
      ctx.on('connection/reset', invalidate),
    ]
    return () => {
      controller.dispose()
      for (const dispose of disposers) dispose()
    }
  }, 'ui-settings-connectors: pushed invalidations')
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    group: 'extensions',
    id: 'connectors',
    order: 16,
    label: () => t('nav'),
    search: () => [{
      anchor: GITHUB_ANCHOR,
      label: t('githubTitle'),
      keywords: t('searchKeywords').split(',').map(word => word.trim()),
    }],
    locale: NS,
    inject: () => controller.inject(),
  }, ConnectorsSection))
  ctx.slots.inject('plugins.item', () => ctx.slots.register({
    name: 'plugins.item',
    id: 'github',
    order: 50,
    label: () => t('githubTitle'),
    locale: NS,
    inject: () => controller.inject(),
  }, GitHubPluginItem))
}
