/**
 * Browser half: register `source-control` as a right-Sidebar tab type,
 * `scm-diff` as the viewer of the comparison addresses its rows open, and
 * `scm-commit` as the viewer of the commits its Graph opens.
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
import type {} from '@squidharness/squid-client-ui-settings/client'
import { DELIVERABLES_NS } from '@squidharness/squid-client-ui-deliverables/client'
import { CommitBody } from './CommitBody.tsx'
import {
  SCM_COMMIT_ID, scmCommitDefinition, SCM_DIFF_ID, scmDiffDefinition, SOURCE_CONTROL_ID, sourceControlDefinition, sourceControlShortcut,
} from './definition.tsx'
import { DiffBody } from './DiffBody.tsx'
import { en, zh } from './locales.ts'
import { sourceControlCalls, type SourceControlInjected } from './remote.ts'
import { SourceControlBody } from './SourceControlBody.tsx'
import { DiffTitle, SourceControlTitle } from './SourceControlTitle.tsx'

export type { SidebarSourceControlKey } from './locales.ts'
export type { ScmOperation, ScmOperationResult, SourceControlInjected, SourceControlRemote } from './remote.ts'
export type { SourceControlBodyProps } from './SourceControlBody.tsx'
export type { DiffBodyInjected, DiffBodyProps } from './DiffBody.tsx'
export { parseScmCommitAddress, parseScmDiffAddress, scmCommitAddress, scmDiffAddress } from './diff-address.ts'
export type { SourceControlCommandSidebar } from './definition.tsx'
export type { ScmCommitCoordinates, ScmDiffCoordinates } from './diff-address.ts'
export type { CommitBodyProps } from './CommitBody.tsx'
export type { ScmGroupId, ScmGroupView, ScmRow, ScmTone, ScmTreeNode, ScmViewMode } from './model.ts'
export type { SourceControlTitleProps } from './SourceControlTitle.tsx'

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
    ctx.effect(() => ctx.shortcuts.register(sourceControlShortcut(t, ctx.sidebarRight)), 'ui-sidebar-source-control: shortcut')
  })
  ctx.effect(() => ctx.sidebarRightTabs.register(sourceControlDefinition(t)), 'ui-sidebar-source-control: type')
  ctx.effect(() => ctx.sidebarRightTabs.register(scmDiffDefinition(t)), 'ui-sidebar-source-control: diff type')
  ctx.effect(() => ctx.sidebarRightTabs.register(scmCommitDefinition(t)), 'ui-sidebar-source-control: commit type')
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sidebar-source-control: dictionaries')
  const calls = sourceControlCalls(ctx.remote)
  // An authentication failure links to Settings → Connectors when Settings is mounted.
  let openConnectors: (() => void) | undefined
  ctx.inject(['settingsNavigation'], (scope) => {
    openConnectors = () => { scope.settingsNavigation.open({ section: 'connectors' }) }
    scope.effect(() => () => { openConnectors = undefined }, 'ui-sidebar-source-control: settings navigation')
  })
  const bodyCalls = (): SourceControlInjected => openConnectors === undefined ? calls : { ...calls, openConnectors }
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: SOURCE_CONTROL_ID, locale: NS, inject: bodyCalls },
    SourceControlBody,
  )), 'ui-sidebar-source-control: body')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: SOURCE_CONTROL_ID, locale: NS },
    SourceControlTitle,
  )), 'ui-sidebar-source-control: title')
  // FileDiff speaks the review tab's copy, so the comparison body also receives that namespace.
  const diffT = ctx.locale.bind(DELIVERABLES_NS)
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: SCM_DIFF_ID, locale: NS, inject: () => ({ ...calls, diffT }) },
    DiffBody,
  )), 'ui-sidebar-source-control: diff body')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: SCM_COMMIT_ID, locale: NS, inject: () => calls },
    CommitBody,
  )), 'ui-sidebar-source-control: commit body')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: SCM_DIFF_ID },
    DiffTitle,
  )), 'ui-sidebar-source-control: diff title')
}
