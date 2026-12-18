/**
 * What this package's tab types ARE. `source-control` is a page, not a
 * viewer: it claims no address, and the guide page offers it next to the Files
 * entry. `scm-diff` is a viewer of the `squid-resource://scm-diff/…` addresses
 * a row mints, one comparison per tab, named as VS Code names them.
 * `scm-commit` views the `squid-resource://scm-commit/…` address a Graph
 * commit mints: the commit's changed files.
 */
import type { ShortcutCommand, ShortcutCommandId } from '@squidharness/squid-client-shortcuts/client'
import type { SidebarRightTabDefinition, SidebarRightTarget } from '@squidharness/squid-client-ui-sidebar-right/client'
import type { TranslateNS } from '@squidharness/squid-client-locale/client'
import { GuideArtworkSourceControl } from '@squidharness/squid-client-ui-primitives'
import type { ScmDiffRequest } from '@squidharness/squid-api-source-control/types'
import { parseScmCommitAddress, parseScmDiffAddress, shortCommit } from './diff-address.ts'
import { splitPath } from './model.ts'
import type {} from './locales.ts'

/** The tab kind this package owns. */
export const SOURCE_CONTROL_KIND = 'source-control'

/** This implementation's identity in the tab system, and the key its body registers under. */
export const SOURCE_CONTROL_ID = '@squidharness/squid-client-ui-sidebar-source-control'

/** The command that opens the tab. */
export const SOURCE_CONTROL_COMMAND = 'workspace.sourceControl' as ShortcutCommandId

/**
 * The type's registry definition.
 * @param t - namespace-bound translate, read fresh on every label call.
 * @returns the definition to register.
 */
export function sourceControlDefinition(t: TranslateNS<'sidebarSourceControl'>): SidebarRightTabDefinition {
  return {
    id: SOURCE_CONTROL_ID,
    kind: SOURCE_CONTROL_KIND,
    priority: 'builtin',
    title: () => t('type.label'),
    guide: [{
      id: 'source-control',
      commandId: SOURCE_CONTROL_COMMAND,
      order: 15,
      title: () => t('guide.title'),
      description: () => t('guide.description'),
      icon: GuideArtworkSourceControl,
    }],
  }
}

/** The comparison tab kind. */
export const SCM_DIFF_KIND = 'scm-diff'

/** The comparison type's identity, and the key its body and title register under. */
export const SCM_DIFF_ID = `${SOURCE_CONTROL_ID}/diff`

/**
 * The comparison type's registry definition.
 * @param t - namespace-bound translate, read fresh on every title call.
 * @returns the definition to register.
 */
export function scmDiffDefinition(t: TranslateNS<'sidebarSourceControl'>): SidebarRightTabDefinition {
  return {
    id: SCM_DIFF_ID,
    kind: SCM_DIFF_KIND,
    patterns: ['squid-resource://scm-diff/**'],
    priority: 'builtin',
    canOpen: address => parseScmDiffAddress(address) !== undefined,
    title: (address) => {
      const coordinates = parseScmDiffAddress(address)
      if (coordinates === undefined) return address
      return t('diff.title', { file: splitPath(coordinates.path).name, side: diffSideLabel(coordinates, t) })
    },
  }
}

/**
 * The words for a comparison's side: the group's name, or the commit's short name.
 * @param request - the comparison request.
 * @param t - namespace-bound translate.
 * @returns the label.
 */
export function diffSideLabel(request: ScmDiffRequest, t: TranslateNS<'sidebarSourceControl'>): string {
  return request.side === 'commit' ? t('diff.side.commit', { commit: shortCommit(request.commit ?? '') }) : t(`diff.side.${request.side}`)
}

/** The commit tab kind. */
export const SCM_COMMIT_KIND = 'scm-commit'

/** The commit type's identity, and the key its body registers under. */
export const SCM_COMMIT_ID = `${SOURCE_CONTROL_ID}/commit`

/**
 * The commit type's registry definition.
 * @param t - namespace-bound translate, read fresh on every title call.
 * @returns the definition to register.
 */
export function scmCommitDefinition(t: TranslateNS<'sidebarSourceControl'>): SidebarRightTabDefinition {
  return {
    id: SCM_COMMIT_ID,
    kind: SCM_COMMIT_KIND,
    patterns: ['squid-resource://scm-commit/**'],
    priority: 'builtin',
    canOpen: address => parseScmCommitAddress(address) !== undefined,
    title: (address) => {
      const coordinates = parseScmCommitAddress(address)
      return coordinates === undefined ? address : t('commitTab.title', { commit: shortCommit(coordinates.commit) })
    },
  }
}

/** The right Sidebar calls the command needs. */
export interface SourceControlCommandSidebar {
  /** @param element - the input element of the gesture. @returns the Session pane the command acts on. */
  commandTarget(element: Element | null): SidebarRightTarget | undefined
  /** @param kind - the tab type. @param target - the Session pane to open it in. */
  openTabFromTarget(kind: string, target: SidebarRightTarget): void
}

/**
 * The command that opens or focuses the tab: Ctrl/Cmd+Shift+G on Desktop, as
 * in VS Code; the Web adds Alt because the browser owns Ctrl+Shift+G.
 * @param t - namespace-bound translate.
 * @param sidebar - the right Sidebar, which resolves the Session to open the tab in.
 * @returns the shortcut command to register.
 */
export function sourceControlShortcut(t: TranslateNS<'sidebarSourceControl'>, sidebar: SourceControlCommandSidebar): ShortcutCommand {
  return {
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
      const target = sidebar.commandTarget(element)
      if (target === undefined) return { status: 'blocked', reason: t('shortcut.noSession') }
      return { status: 'handled', run: () => { sidebar.openTabFromTarget(SOURCE_CONTROL_KIND, target) } }
    },
  }
}
