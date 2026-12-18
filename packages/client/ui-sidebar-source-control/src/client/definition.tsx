/**
 * What this package's two tab types ARE. `source-control` is a page, not a
 * viewer: it claims no address, and the guide page offers it next to the Files
 * entry. `scm-diff` is a viewer of the `squid-resource://scm-diff/…` addresses
 * a row mints, one comparison per tab, named as VS Code names them.
 */
import type { ShortcutCommandId } from '@squidharness/squid-client-shortcuts/client'
import type { SidebarRightTabDefinition } from '@squidharness/squid-client-ui-sidebar-right/client'
import type { TranslateNS } from '@squidharness/squid-client-locale/client'
import { GuideArtworkSourceControl } from '@squidharness/squid-client-ui-primitives'
import { parseScmDiffAddress } from './diff-address.ts'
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
      return t('diff.title', { file: splitPath(coordinates.path).name, side: t(`diff.side.${coordinates.side}`) })
    },
  }
}
