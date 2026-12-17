/**
 * What the `source-control` tab type IS: a page, not a viewer. It claims no
 * address; the guide page offers it next to the Files entry.
 */
import type { ShortcutCommandId } from '@squidharness/squid-client-shortcuts/client'
import type { SidebarRightTabDefinition } from '@squidharness/squid-client-ui-sidebar-right/client'
import type { TranslateNS } from '@squidharness/squid-client-locale/client'
import { GuideArtworkSourceControl } from '@squidharness/squid-client-ui-primitives'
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
