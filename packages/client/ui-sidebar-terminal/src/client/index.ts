/** Register interactive terminal tabs and explicit process cleanup with the sidebar. */
// Type-only: the optional ctx.configForms Context merge used to store the default profile.
import type {} from '@squidharness/squid-client-ui-settings/client'
import type { ShortcutCommandId } from '@squidharness/squid-client-shortcuts/client'
import type { Context } from '@squidharness/cordis'
import type { WebTerminalId } from '@squidharness/squid-api-terminal-controller/types'
import type { SidebarRightTabParamsMap, TabId } from '@squidharness/squid-client-ui-sidebar-right/client'
import type { SessionId } from '@squidharness/squid-session/types'
import type {} from '@squidharness/squid-api-terminal-controller/client'
import type {} from '@squidharness/squid-client-ui-sidebar-right/client'
import type {} from '@squidharness/squid-client-ui-renderer/client'
import type {} from '@squidharness/squid-client-locale/client'
import type {} from '@squidharness/squid-client-ui-session/client'
import type {} from '@squidharness/squid-client-ui-theme/client'
import { PluginArtworkTerminal } from '@squidharness/squid-client-ui-primitives'
import { TerminalGuide, type TerminalGuideInjected } from './TerminalGuide.tsx'
import { AgentTerminalGuide, type AgentTerminalGuideInjected } from './AgentTerminalGuide.tsx'
import { LazyTerminalBody } from './LazyTerminalBody.tsx'
import { TerminalTitle } from './TerminalTitle.tsx'
// import { TerminalRecovery, type TerminalRecoveryInjected } from './TerminalRecovery.tsx'
// import { TerminalCleanup, type TerminalCleanupInjected } from './TerminalCleanup.tsx'
import type { TerminalBodyInjected, TerminalInjected } from './face.ts'
import { en, zh } from './locales.ts'

/** Services needed by the terminal's two sidebar seats. */
export const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs', 'webTerminals', 'theme', 'shortcuts']

/** Profile entry id of the terminal controller, whose `defaultProfile` field the menu writes. */
export const TERMINAL_CONTROLLER_ENTRY = 'terminal-controller'

/**
 * Register the terminal type, observable views and background process cleanup.
 * @param ctx - Client root Context with sidebar and terminal services.
 */
export function apply(ctx: Context): void {
  // let disposed = false
  // const recovered = new Map<SessionId, Promise<void>>()
  // ctx.effect(() => () => { disposed = true; recovered.clear() }, 'ui-sidebar-terminal.lifetime')
  ctx.effect(() => {
    const sync = (): void => { ctx.webTerminals.retainTabs(ctx.sidebarRight.openTabs.getSnapshot().filter(tab => tab.kind === 'terminal')) }
    const unsubscribe = ctx.sidebarRight.openTabs.subscribe(sync)
    sync()
    return () => { unsubscribe(); ctx.webTerminals.retainTabs([]) }
  }, 'ui-sidebar-terminal.window-holds')
  const target = (sessionId: SessionId, key: string): SidebarRightTabParamsMap['terminal'] | undefined =>
    ctx.sidebarRight.tabDomain.occurrence(sessionId, { id: key as TabId }).navigation.getSnapshot().params as
      SidebarRightTabParamsMap['terminal'] | undefined
  const terminalId = (sessionId: SessionId, key: string): WebTerminalId | undefined => {
    const params = target(sessionId, key)
    return params !== undefined && 'terminalId' in params ? params.terminalId : undefined
  }
  const view = (sessionId: SessionId, key: string) => {
    const params = target(sessionId, key)
    const contentId = ctx.sidebarRight.tabDomain.occurrence(sessionId, { id: key as TabId }).navigation.getSnapshot().address
    const launch = params === undefined ? undefined
      : 'profileId' in params ? { profileId: params.profileId }
        : 'shellPath' in params ? { shellPath: params.shellPath } : undefined
    return ctx.webTerminals.view(sessionId, key, contentId, terminalId(sessionId, key), launch)
  }
  const namespace = 'sidebarTerminal'
  const id = '@squidharness/squid-client-ui-sidebar-terminal'
  const t = ctx.locale.bind(namespace)
  ctx.effect(() => ctx.shortcuts.register({
    id: 'terminal.new' as ShortcutCommandId, label: () => t('new'), aliases: ['new terminal', 'shell'],
    defaults: {
      'desktop:macos': { code: 'Backquote', modifiers: ['control'] },
      'desktop:windows': { code: 'Backquote', modifiers: ['control'] },
      'desktop:linux': { code: 'Backquote', modifiers: ['control'] },
      'web:macos': { code: 'Backquote', modifiers: ['control'] },
      'web:windows': { code: 'Backquote', modifiers: ['control'] },
    },
    regions: ['page', 'editable', 'terminal'], modals: [],
    resolve: ({ target: element }) => {
      const target = ctx.sidebarRight.commandTarget(element)
      if (target === undefined) return { status: 'blocked', reason: t('shortcut.noSession') }
      return { status: 'handled', run: () => { ctx.sidebarRight.openTabFromTarget('terminal', target) } }
    },
  }), 'ui-sidebar-terminal: shortcut')
  ctx.effect(() => ctx.locale.register(namespace, { zh, en }), 'ui-sidebar-terminal.copy')
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id, kind: 'terminal', multiple: true, priority: 'builtin', title: () => t('title'),
    guide: [{ id: 'new', order: 20, title: () => t('new'), description: () => t('description'), icon: PluginArtworkTerminal }],
  }), 'ui-sidebar-terminal.type')
  ctx.effect(() => ctx.sidebarRight.registerCloseHandler('terminal', (sessionId, tab) => {
    ctx.webTerminals.close(sessionId, tab.id, tab.contentId, terminalId(sessionId, tab.id))
  }), 'ui-sidebar-terminal.close')
  const inject = (sessionId: SessionId): TerminalInjected => ({
    view: key => view(sessionId, key),
    keyedHooks: { terminal: key => view(sessionId, key).state },
  })
  const theme: TerminalBodyInjected['hooks']['theme'] = {
    getSnapshot: () => ctx.theme.getTheme(),
    subscribe: listener => ctx.on('theme/change', listener),
  }
  // Optional: without the settings service the profile menu offers no default action.
  const forms = ctx.get('configForms')
  ctx.effect(() => ctx.slots.inject('sidebar.right.tab.guide.entry', () => ctx.slots.register({
    name: 'sidebar.right.tab.guide.entry', key: id, locale: namespace,
    inject: (sessionId): TerminalGuideInjected => ({
      hooks: { shortcuts: ctx.shortcuts.catalog },
      loadShells: signal => ctx.webTerminals.launchShells(sessionId, signal),
      selectShell: (profileId) => { ctx.webTerminals.selectShell(profileId) },
      ...forms === undefined ? {} : {
        setDefaultProfile: (profileId: string) => forms.get(TERMINAL_CONTROLLER_ENTRY).set('defaultProfile', profileId),
      },
    }),
  }, TerminalGuide)), 'ui-sidebar-terminal.guide')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: id, locale: namespace,
      inject: (sessionId): TerminalBodyInjected => ({ ...inject(sessionId), hooks: { theme } }),
    }, LazyTerminalBody,
  )), 'ui-sidebar-terminal.body')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: id, locale: namespace, inject }, TerminalTitle,
  )), 'ui-sidebar-terminal.title')
  // Agent terminals: a second tab kind that follows the agent's own shells and never closes them.
  const agentId = `${id}/agent`
  const agentTerminalId = (sessionId: SessionId, key: string): string | undefined => {
    const params = ctx.sidebarRight.tabDomain.occurrence(sessionId, { id: key as TabId }).navigation.getSnapshot().params as
      SidebarRightTabParamsMap['agent-terminal'] | undefined
    return params?.terminalId
  }
  const agentView = (sessionId: SessionId, key: string) => ctx.webTerminals.agentView(sessionId, key, agentTerminalId(sessionId, key) ?? '')
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: agentId, kind: 'agent-terminal', multiple: true, priority: 'builtin', title: () => t('agentTitle'),
    guide: [{ id: 'agents', order: 21, title: () => t('agentTitle'), description: () => t('agentDescription'), icon: PluginArtworkTerminal }],
  }), 'ui-sidebar-terminal.agent-type')
  ctx.effect(() => ctx.sidebarRight.registerCloseHandler('agent-terminal', (sessionId, tab) => {
    ctx.webTerminals.releaseAgentView(sessionId, tab.id)
  }), 'ui-sidebar-terminal.agent-close')
  ctx.effect(() => ctx.slots.inject('sidebar.right.tab.guide.entry', () => ctx.slots.register({
    name: 'sidebar.right.tab.guide.entry', key: agentId, locale: namespace,
    inject: (sessionId): AgentTerminalGuideInjected => ({
      loadAgentTerminals: signal => ctx.webTerminals.agentTerminals(sessionId, signal),
    }),
  }, AgentTerminalGuide)), 'ui-sidebar-terminal.agent-guide')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: agentId, locale: namespace,
      inject: (sessionId): TerminalBodyInjected => ({
        view: key => agentView(sessionId, key),
        keyedHooks: { terminal: key => agentView(sessionId, key).state },
        hooks: { theme },
      }),
    }, LazyTerminalBody,
  )), 'ui-sidebar-terminal.agent-body')
  // ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
  //   name: 'conversation.session.header.actions', id, locale: namespace,
  //   inject: (sessionId): TerminalRecoveryInjected => ({
  //     restore: () => {
  //       let pending = recovered.get(sessionId)
  //       if (pending === undefined) {
  //         for (const tab of ctx.sidebarRight.tabsIn(sessionId)) {
  //           if (tab.kind === 'terminal') view(sessionId, tab.id)
  //         }
  //         pending = ctx.webTerminals.recover(sessionId).then((terminals) => {
  //           if (disposed) return
  //           for (const info of terminals) ctx.sidebarRight.openTabIn(sessionId, 'terminal', {
  //             params: { terminalId: info.id },
  //           })
  //         }).catch((error: unknown) => { recovered.delete(sessionId); throw error })
  //         recovered.set(sessionId, pending)
  //       }
  //       return pending
  //     },
  //   }),
  // }, TerminalRecovery)), 'ui-sidebar-terminal.recovery')
  // ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
  //   name: 'shell.overlay', id, locale: namespace,
  //   inject: (): TerminalCleanupInjected => ({
  //     hooks: { closeFailures: ctx.webTerminals.closeFailures },
  //     retryClose: (terminalId) => { ctx.webTerminals.retryClose(terminalId) },
  //   }),
  // }, TerminalCleanup)), 'ui-sidebar-terminal.cleanup')
}
