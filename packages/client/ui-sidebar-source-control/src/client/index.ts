/**
 * Browser half: register `source-control` as a right-Sidebar tab type.
 *
 * The public two-stage path: the type into `ctx.sidebarRightTabs`, the body
 * into the keyed `sidebar.right.pane.tab` seat and the chip title into the
 * keyed `sidebar.right.pane.tab.title` seat, both under the type's `id`. The
 * `workspace.sourceControl` command opens the tab (Ctrl/Cmd+Shift+G on Desktop,
 * as in VS Code).
 */
import type { Context as ClientContext } from '@squidharness/cordis'
import type {} from '@squidharness/squid-api-remotes/client'
import type {} from '@squidharness/squid-client-ui-renderer/client'
import type {} from '@squidharness/squid-client-ui-session/client'
import type {} from '@squidharness/squid-client-ui-sidebar-right/client'
import { SOURCE_CONTROL_COMMAND, SOURCE_CONTROL_ID, SOURCE_CONTROL_KIND, sourceControlDefinition } from './definition.tsx'
import { en, zh } from './locales.ts'
import { sourceControlCalls } from './remote.ts'
import { SourceControlBody } from './SourceControlBody.tsx'
import { SourceControlTitle } from './SourceControlTitle.tsx'

export type { SidebarSourceControlKey } from './locales.ts'
export type { SourceControlInjected, SourceControlRemote } from './remote.ts'
export type { SourceControlBodyProps } from './SourceControlBody.tsx'
export type { ScmGroupId, ScmGroupView, ScmTone } from './model.ts'

/** This package's copy namespace. */
const NS = 'sidebarSourceControl'

/** Required browser services: the tab registry, the keyed seat, the Remote carrier and its namespace, and copy. */
export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'remote', 'remote.sourceControl']

/**
 * Client plugin body: register the type, its dictionaries, its body, its chip title, and its command.
 * @param ctx - client root context carrying the registry, the slots, and the Remote face.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.inject(['shortcuts'], (ctx) => {
    ctx.effect(() => ctx.shortcuts.register({
      id: SOURCE_CONTROL_COMMAND, label: () => t('guide.title'), aliases: ['source control', 'git', 'scm'],
      defaults: {
        'desktop:macos': { code: 'KeyG', modifiers: ['primary', 'shift'] },
        'desktop:windows': { code: 'KeyG', modifiers: ['primary', 'shift'] },
        'desktop:linux': { code: 'KeyG', modifiers: ['primary', 'shift'] },
        'web:macos': { code: 'KeyG', modifiers: ['primary', 'shift', 'alt'] },
        'web:windows': { code: 'KeyG', modifiers: ['primary', 'shift', 'alt'] },
      },
      regions: ['page', 'editable', 'terminal'], modals: [],
      resolve: ({ target: element }) => {
        const target = ctx.sidebarRight.commandTarget(element)
        if (target === undefined) return { status: 'blocked', reason: t('shortcut.noSession') }
        return { status: 'handled', run: () => { ctx.sidebarRight.openTabFromTarget(SOURCE_CONTROL_KIND, target) } }
      },
    }), 'ui-sidebar-source-control: shortcut')
  })
  ctx.effect(() => ctx.sidebarRightTabs.register(sourceControlDefinition(t)), 'ui-sidebar-source-control: type')
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sidebar-source-control: dictionaries')
  const calls = sourceControlCalls(ctx.remote)
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: SOURCE_CONTROL_ID, locale: NS, inject: () => calls },
    SourceControlBody,
  )), 'ui-sidebar-source-control: body')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: SOURCE_CONTROL_ID },
    SourceControlTitle,
  )), 'ui-sidebar-source-control: title')
}
