/**
 * The open-to-the-side action of a Session row (specs/client/0014): one
 * `sidebar.workspaces.session.menu.item` row that opens the Session in a new
 * pane, the keyboard counterpart of dragging the row into the main area.
 */
import { MenuItemButton } from '@squidharness/squid-client-ui-primitives'
import type { HostObservable } from '@squidharness/squid-client-ui-slots'
import type { SessionId } from '@squidharness/squid-session/types'
import type { SessionMenuItemProps } from '../contract/slots.ts'
import type { SessionSplitView } from '../navigation.ts'

/** Split source and actions of the open-to-the-side row. */
export interface OpenToSideInjected {
  hooks: {
    /** Live split view; the row re-evaluates its availability when panes change. */
    split: HostObservable<SessionSplitView>
    /** Archived Session ids (an archived Session does not open). */
    archived: HostObservable<ReadonlySet<SessionId>>
  }
  /** Whether the Session can open in a new pane now. */
  canOpenToSide: (sessionId: SessionId) => boolean
  /** Open the Session in a new pane after the last one. */
  openToSide: (sessionId: SessionId) => void
}

/**
 * Menu row (order 350): open the Session in a new pane; disabled while no pane
 * can be added for it and absent on archived rows.
 * @param props - owner share, menu open state, and the split share.
 * @returns the row, or null for an archived Session.
 */
export function OpenToSideMenuItem({
  sessionId, useMenuOpenState, useSplit, useArchived, canOpenToSide, openToSide, t,
}: SessionMenuItemProps<OpenToSideInjected>) {
  const [, setMenuOpen] = useMenuOpenState()
  useSplit(split => split.references)
  const archived = useArchived(set => set.has(sessionId))
  if (archived) return null
  return (
    <MenuItemButton
      disabled={!canOpenToSide(sessionId)}
      onSelect={() => {
        setMenuOpen(false)
        openToSide(sessionId)
      }}
    >
      {t('split.openToSide')}
    </MenuItemButton>
  )
}
