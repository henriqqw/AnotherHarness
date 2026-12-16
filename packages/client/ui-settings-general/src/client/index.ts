/**
 * Settings shell and ownerless-copy plugin, browser half: renders the
 * `sidebar.settings` occupant — panel chrome, section navigation, and the
 * onboarding stage — and registers everything on the Settings pages that
 * belongs to no single feature: the trigger/header chrome content,
 * local-document action, General section, and `settings` dictionaries.
 * Feature-owned rows and sections stay with their features.
 * Export discipline: packages/client/AGENTS.md.
 */
import type { Context as ClientContext } from '@squidharness/cordis'
// Type-only: pulls the ctx.remote merge and its fixed Host facts.
import type {} from '@squidharness/squid-api-remotes/client'
import type { ConnectionHandle } from '@squidharness/squid-client-connection/client'
import { resolveSlotLabel, slotOptionsOf } from '@squidharness/squid-client-ui-slots'
import type { HostObservable } from '@squidharness/squid-client-ui-slots'
import { closeTopModal } from '@squidharness/squid-client-ui-primitives'
// Type-only: the settings slot declarations plus the ctx.configForms Context
// merge. Cross-plugin collaboration goes through the service, never a value
// import (client bundle purity gate).
import type { SettingsNavGroup, SettingsNavigation } from '@squidharness/squid-client-ui-settings/client'
// Type-only: pulls ctx.locale into this program.
import type {} from '@squidharness/squid-client-locale/client'
import type {} from '@squidharness/squid-client-ui-renderer/client'
import type {} from '@squidharness/squid-client-ui-session/client'
import type {
  SettingsOnboardingStep, SettingsRootInjected, SettingsSectionRow,
} from './shell-contract.ts'
import type { ShortcutCommandId } from '@squidharness/squid-client-shortcuts/client'
import { createSettingsShellStore } from './shell-store.ts'
import { SettingsRoot } from './SettingsRoot.tsx'
import { DesktopUpdateBadge } from './DesktopUpdateIndicator.tsx'
import type { DesktopUpdateBridge } from '../types.ts'
import { DesktopUpdateSource } from './desktop-update-source.ts'
import { CloseLabel, HeaderContent, TriggerContent } from './chrome.tsx'
import { GeneralSection, type GeneralRow, type GeneralSectionInjected } from './GeneralSection.tsx'
import { CurrentVersionRow } from './CurrentVersionRow.tsx'
import { DeveloperToolsRow, type DeveloperToolsRowInjected } from './DeveloperToolsRow.tsx'
import { SettingsDocumentAction } from './SettingsDocumentAction.tsx'
import type { SettingsDocumentActionInjected } from './SettingsDocumentAction.tsx'
import { SettingsDocumentStore } from './settings-document-store.ts'
import { en, zh, type SettingsKey } from './locales.ts'
import { resolveSearchRows, type SettingsSearchEntry } from './search.ts'

export type {
  CloseLabelProps, HeaderContentProps, TriggerContentProps,
} from './chrome.tsx'
export type {
  GeneralSectionComponentProps, GeneralSectionInjected,
} from './GeneralSection.tsx'
export type { SettingsDocumentActionInjected, SettingsDocumentActionProps } from './SettingsDocumentAction.tsx'
export type { SettingsDocumentState } from './settings-document-store.ts'
export { SettingsDocumentStore } from './settings-document-store.ts'
export type { SettingsKey } from './locales.ts'

declare module '@squidharness/squid-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Shell chrome + shell-owned General section copy. */
    settings: SettingsKey
  }
}

/** Dictionary namespace owned by this plugin (shell chrome + General copy). */
const NS = 'settings'

/** Nav groups a registration may name; anything else is listed under Extensions. */
const NAV_GROUPS: ReadonlySet<string> = new Set<SettingsNavGroup>(['general', 'ai', 'extensions', 'data'])

/**
 * Read a registration's nav group. Typed registrants always name one; a
 * dynamic package's untyped registration may not, and its page is an extension.
 * @param group - the registered group option.
 * @returns the group the page is listed under.
 */
function navGroupOf(group: unknown): SettingsNavGroup {
  return typeof group === 'string' && NAV_GROUPS.has(group) ? group as SettingsNavGroup : 'extensions'
}

/**
 * Required services (cordis fiber inject). The target slots are declared by
 * ui-settings' apply, whose activation order relative to this one is NOT
 * constrained; registrations depend on their slots through `slots.inject()`.
 */
export const inject = ['slots', 'locale', 'connection', 'remote', 'remote.settings', 'configForms', 'shortcuts']

/**
 * Register the `settings` dictionaries, the chrome content, and the General
 * section, each once its slot declaration is on the ledger.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  // Copy freshness is framework-owned: components read the standard `t`
  // seat, and the nav label and search rows are thunks the owner resolves per
  // read — no locale/change re-registration wiring.
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item', id: 'developer-tools', order: 15, section: 'about', locale: NS,
    search: () => [{ anchor: 'developer-tools', label: t('developerTools.title') }],
    inject: (): DeveloperToolsRowInjected => ({
      hooks: { developerTools: ctx.configForms.developerTools.enabled },
      setEnabled: enabled => ctx.configForms.developerTools.setEnabled(enabled),
    }),
  }, DeveloperToolsRow))
  // Version information follows the core preferences.
  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item', id: 'current-version', order: 100, section: 'about', locale: NS,
    search: () => [{ anchor: 'current-version', label: t('general.versionSearch') }],
  }, CurrentVersionRow))
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-settings-general: dictionaries')
  const connection = ctx.get('connection') as ConnectionHandle
  type CarrierGlobal = typeof globalThis & { squidDesktop?: { protocolVersion: number; updates?: DesktopUpdateBridge } }
  const carrier = (globalThis as CarrierGlobal).squidDesktop
  const desktopUpdate = new DesktopUpdateSource(carrier?.protocolVersion === 1 ? carrier.updates : undefined)
  ctx.effect(() => () => { desktopUpdate.dispose() }, 'ui-settings-general: desktop update carrier')
  ctx.slots.inject('sidebar.toggle.badge', () => ctx.slots.register({
    name: 'sidebar.toggle.badge', locale: NS,
    inject: () => ({ hooks: { desktopUpdate: desktopUpdate.store, connectionState: connection.state } }),
  }, DesktopUpdateBadge))

  // The shared ConfigForm mirror updates after document commits and reconnects.
  const documentController = ctx.remote.$host.isLoopback
    ? new SettingsDocumentStore(ctx, ctx.configForms.describe())
    : undefined
  const documentInjected = documentController === undefined
    ? undefined
    : (): SettingsDocumentActionInjected => ({
      controller: documentController,
      hooks: { snapshot: documentController.store },
    })
  ctx.effect(() => () => { documentController?.dispose() }, 'ui-settings-general: document action directory')
  // The settings shell: this package occupies the sidebar-owned hole and
  // declares the settings slots. Ledger → nav-row projection as an observable
  // source (uSES contract: getSnapshot returns the cached rows until the
  // ledger version moves). Labels may be locale-following thunks, so the cache
  // key includes the locale revision and subscribers ride both sources.
  let rowsVersion = -1
  let rowsRevision = -1
  let rows: readonly SettingsSectionRow[] = []
  let onboardingVersion = -1
  let onboardingSteps: readonly SettingsOnboardingStep[] = []
  // Attention: the union of the pages' live sources. The snapshot keeps its
  // reference until the set of flagged ids changes; subscribers follow the
  // sources of whichever pages are registered now.
  const attentionSources = (): [string, HostObservable<boolean>][] => ctx.slots.entries('settings.section')
    .flatMap((entry) => {
      const source = slotOptionsOf('settings.section', entry).attention
      /* v8 ignore next -- list-slot registration requires id (SlotCore rejects an entry without one) */
      return source === undefined ? [] : [[entry.options.id ?? '', source] as [string, HostObservable<boolean>]]
    })
  let attentionKey = ''
  let attentionIds: ReadonlySet<string> = new Set()
  const attention: HostObservable<ReadonlySet<string>> = {
    getSnapshot: () => {
      const ids = attentionSources().filter(([, source]) => source.getSnapshot()).map(([id]) => id)
      const key = ids.join('\n')
      if (key !== attentionKey) {
        attentionKey = key
        attentionIds = new Set(ids)
      }
      return attentionIds
    },
    subscribe: (listener) => {
      let offSources: (() => void)[] = []
      const bind = (): void => {
        for (const off of offSources) off()
        offSources = attentionSources().map(([, source]) => source.subscribe(listener))
      }
      bind()
      const offLedger = ctx.slots.subscribe('settings.section', () => {
        bind()
        listener()
      })
      return () => {
        offLedger()
        for (const off of offSources) off()
      }
    },
  }
  // The search index, rebuilt per query from both ledgers in the active locale.
  const searchIndex = (): readonly SettingsSearchEntry[] => {
    const entries: SettingsSearchEntry[] = []
    const sections = [...ctx.slots.entries('settings.section')].sort((a, b) => (a.options.order ?? 0) - (b.options.order ?? 0))
    let generalPage = ''
    for (const entry of sections) {
      /* v8 ignore next -- list-slot registration requires id */
      const section = entry.options.id ?? ''
      const page = resolveSlotLabel(entry.options.label) ?? section
      if (section === 'general') generalPage = page
      entries.push({ section, page, label: page, keywords: [] })
      for (const row of resolveSearchRows(slotOptionsOf('settings.section', entry).search)) {
        entries.push({ section, page, anchor: row.anchor, label: row.label, keywords: row.keywords ?? [] })
      }
    }
    for (const entry of ctx.slots.entries('settings.general.item')) {
      for (const row of resolveSearchRows(slotOptionsOf('settings.general.item', entry).search)) {
        entries.push({ section: 'general', page: generalPage, anchor: row.anchor, label: row.label, keywords: row.keywords ?? [] })
      }
    }
    return entries
  }
  const shellInjected = (): SettingsRootInjected => ({
    openDesktopUpdate: () => { desktopUpdate.open() },
    reconnect: () => { connection.reconnect() },
    searchIndex,
    hooks: {
      attention,
      shortcuts: ctx.shortcuts.catalog,
      desktopUpdate: desktopUpdate.store,
      connectionState: connection.state,
      sections: {
        getSnapshot: () => {
          const version = ctx.slots.getVersion('settings.section')
          const revision = ctx.locale.getSnapshot().revision
          if (version !== rowsVersion || revision !== rowsRevision) {
            rowsVersion = version
            rowsRevision = revision
            rows = ctx.slots.entries('settings.section')
              .map(e => ({
                /* v8 ignore next -- list-slot registration requires id (SlotCore rejects an entry without one) */
                id: e.options.id ?? '',
                order: e.options.order ?? 0,
                label: resolveSlotLabel(e.options.label) ?? '',
                group: navGroupOf(slotOptionsOf('settings.section', e).group),
              }))
              .sort((a, b) => a.order - b.order)
          }
          return rows
        },
        subscribe: (listener) => {
          const offLedger = ctx.slots.subscribe('settings.section', listener)
          const offLocale = ctx.locale.subscribe(listener)
          return () => {
            offLedger()
            offLocale()
          }
        },
      },
      onboardingSteps: {
        getSnapshot: () => {
          const version = ctx.slots.getVersion('settings.onboarding')
          if (version !== onboardingVersion) {
            onboardingVersion = version
            onboardingSteps = ctx.slots.entries('settings.onboarding')
              .map(e => ({
                /* v8 ignore next -- list-slot registration requires id */
                id: e.options.id ?? '',
                order: e.options.order ?? 0,
              }))
              .sort((a, b) => a.order - b.order)
          }
          return onboardingSteps
        },
        subscribe: listener => ctx.slots.subscribe('settings.onboarding', listener),
      },
    },
  })
  // Deep links: open Settings on a page, at a row. They wait for the shell
  // occupant; with no shell mounted there is no Settings to open.
  let shellActions: ReturnType<ReturnType<typeof createSettingsShellStore>['create']>['actions'] | undefined
  const navigation: SettingsNavigation = {
    open: (target) => { shellActions?.navigate({ section: target.section, anchor: target.anchor }) },
  }
  ctx.provide('settingsNavigation', navigation)
  ctx.slots.inject('sidebar.settings', () => {
    const shellHandle = createSettingsShellStore()
    const shellInstance = shellHandle.create()
    shellActions = shellInstance.actions
    const shellStore: typeof shellHandle = { ...shellHandle, create: () => shellInstance }
    const disposeCommand = ctx.shortcuts.register({
      id: 'settings.open' as ShortcutCommandId, label: () => t('shortcut.open'), aliases: ['settings', 'preferences'],
      defaults: {
        'desktop:macos': { code: 'Comma', modifiers: ['primary'] },
        'desktop:windows': { code: 'Comma', modifiers: ['primary'] },
        'desktop:linux': { code: 'Comma', modifiers: ['primary'] },
        // macOS browsers keep Command+Comma for their own settings.
        'web:macos': { code: 'Comma', modifiers: ['primary', 'alt'] },
        'web:windows': { code: 'Comma', modifiers: ['primary'] },
        'web:linux': { code: 'Comma', modifiers: ['primary'] },
      },
      regions: ['page', 'editable', 'terminal'], modals: ['settings'],
      resolve: ({ modal }) => {
        if (modal !== null && modal !== 'settings') return { status: 'blocked', reason: 'modal' }
        return { status: 'handled', run: () => {
          if (modal === 'settings') closeTopModal(document)
          else shellInstance.actions.open()
        } }
      },
    })

    const disposeSlot = ctx.slots.register({
      name: 'sidebar.settings',
      locale: NS,
      store: shellStore,
      children: {
        'settings.launcher': { kind: 'single', scope: 'root' },
        'settings.trigger': { kind: 'single', scope: 'root' },
        'settings.header': { kind: 'single', scope: 'root' },
        'settings.action': { kind: 'list', scope: 'root' },
        'settings.close': { kind: 'single', scope: 'root' },
        'settings.section': { kind: 'list', scope: 'root' },
        'settings.onboarding': { kind: 'list', scope: 'root' },
      },
      inject: shellInjected,
    }, SettingsRoot)
    return () => {
      shellActions = undefined
      disposeCommand()
      disposeSlot()
    }
  })

  ctx.slots.inject('settings.trigger', () =>
    ctx.slots.register({ name: 'settings.trigger', locale: NS }, TriggerContent))
  ctx.slots.inject('settings.header', () =>
    ctx.slots.register({ name: 'settings.header', locale: NS }, HeaderContent))
  if (documentInjected !== undefined) {
    ctx.slots.inject('settings.action', () => ctx.slots.register({
      name: 'settings.action',
      id: 'open-document',
      order: 0,
      locale: NS,
      inject: documentInjected,
    }, SettingsDocumentAction))
  }
  ctx.slots.inject('settings.close', () =>
    ctx.slots.register({ name: 'settings.close', locale: NS }, CloseLabel))
  // General rows in ledger order with their sections; the ids are the anchors the General page renders.
  let itemsVersion = -1
  let itemRows: readonly GeneralRow[] = []
  const generalItems: HostObservable<readonly GeneralRow[]> = {
    getSnapshot: () => {
      const version = ctx.slots.getVersion('settings.general.item')
      if (version !== itemsVersion) {
        itemsVersion = version
        itemRows = ctx.slots.entries('settings.general.item').map(entry => ({
          /* v8 ignore next -- list-slot registration requires id */
          id: entry.options.id ?? '',
          section: slotOptionsOf('settings.general.item', entry).section,
        }))
      }
      return itemRows
    },
    subscribe: listener => ctx.slots.subscribe('settings.general.item', listener),
  }
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'general',
    order: 0,
    group: 'general',
    label: () => t('general.nav'),
    locale: NS,
    children: { 'settings.general.item': { kind: 'list', scope: 'root' } },
    inject: (): GeneralSectionInjected => ({ hooks: { items: generalItems } }),
  }, GeneralSection))
}
