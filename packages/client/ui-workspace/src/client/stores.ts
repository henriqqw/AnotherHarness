/**
 * The workspace browser's viewing store: the session-list grouping mode,
 * persisted across reloads. Module level exports the factory only (a
 * module-level handle would pin the store identity across plugin reloads);
 * register() receives the factory and the browser derives its PropsStore
 * share from the return type.
 */
import { defineStore, type EngineStoreHandle } from '@squidharness/squid-client-store'
import type { SessionListState } from '@squidharness/squid-api-session-controller/client'
import type { SessionId } from '@squidharness/squid-session/types'
import { reconcileManualOrder, type ArchivedFilter, type SessionRowState } from './tree.ts'

/** Browser-local order account for the hierarchy-free flat Session list. */
export const FLAT_SESSION_ORDER_KEY = '__flat_session_order__'

/** Session-list grouping mode: sibling Workspace sections, a Workspace tree, or one flat list. */
export type SessionGroupBy = 'workspace' | 'workspace-tree' | 'flat' | 'date'

/** Accent a user can give a Workspace glyph (specs/workspace/0003); absent means neutral. */
export type WorkspaceColor = 'red' | 'amber' | 'green' | 'blue' | 'white'
export const WORKSPACE_COLORS: readonly WorkspaceColor[] = ['red', 'amber', 'green', 'blue', 'white']
/** Session order: saved manual positions or current recency. */
export type SessionOrderBy = 'manual' | 'updated'

/** Workspace browser viewing state persisted across surface remounts and reloads. */
type WorkspaceViewState = {
  groupBy: SessionGroupBy
  orderBy: SessionOrderBy
  /** Explicit group expansion keyed by Workspace identity, including descendants in tree mode. */
  groupExpansion: Record<string, boolean>
  /** Saved manual order per Workspace group plus the browser-local flat-list account. */
  sessionOrderByAccount: Record<string, string[]>
  /** Archived-row visibility; omitted in pre-filter v5 snapshots and read as 'default'. */
  archivedFilter?: ArchivedFilter
  /** Browser-local Workspace glyph accents by Workspace id. */
  workspaceColors?: Record<string, WorkspaceColor>
  /** Browser-local pinned Workspace ids; pinned Workspaces lead the list in this order. */
  pinnedWorkspaces?: string[]
  /** The "Only drafts" filter (specs/client/0010); omitted in earlier snapshots and read as off. */
  draftsOnly?: boolean
  /** Browser-local Workspace ids whose Sessions never raise a completion notification (specs/client/0009). */
  mutedWorkspaces?: string[]
}

type SessionOrderSource = {
  members: Readonly<Record<string, readonly SessionId[]>>
  summaries: SessionListState['byId']
  rowState: Pick<SessionRowState, 'pinnedSessionIds' | 'archivedSessionIds'>
}

/**
 * Annotation twin of the actions literal below (the export needs a declared
 * return type); drift fails assignability at the defineStore call.
 */
type WorkspaceViewActions = {
  setGroupBy: (draft: WorkspaceViewState, mode: SessionGroupBy) => void
  setOrderBy: (
    draft: WorkspaceViewState,
    mode: SessionOrderBy,
    initialOrders: Readonly<Record<string, readonly string[]>>,
  ) => void
  setGroupExpanded: (draft: WorkspaceViewState, key: string, expanded: boolean) => void
  retainAccountKeys: (draft: WorkspaceViewState, workspaceKeys: readonly string[]) => void
  syncSessionOrders: (
    draft: WorkspaceViewState,
    orders: Readonly<Record<string, readonly string[]>>,
  ) => void
  setSessionOrder: (
    draft: WorkspaceViewState,
    accountKey: string,
    order: readonly string[],
    initialOrders: Readonly<Record<string, readonly string[]>>,
  ) => void
  pinSessionOrder: (
    draft: WorkspaceViewState,
    sessionId: string,
    accountKeys: readonly string[],
    source: SessionOrderSource,
  ) => void
  setArchivedFilter: (draft: WorkspaceViewState, filter: ArchivedFilter) => void
  setWorkspaceColor: (draft: WorkspaceViewState, workspaceKey: string, color: WorkspaceColor | null) => void
  setWorkspacePinned: (draft: WorkspaceViewState, workspaceKey: string, pinned: boolean) => void
  setDraftsOnly: (draft: WorkspaceViewState, draftsOnly: boolean) => void
  setWorkspaceMuted: (draft: WorkspaceViewState, workspaceKey: string, muted: boolean) => void
}

/** Copy read-only projections into the persisted mutable store representation. */
function copySessionOrders(
  orders: Readonly<Record<string, readonly string[]>>,
): Record<string, string[]> {
  return Object.fromEntries(Object.entries(orders).map(([key, order]) => [key, [...order]]))
}

/**
 * Create the workspace browser viewing store handle.
 * @returns the store handle (spec + type + identity + factory in one).
 */
export function createWorkspaceViewStore(): EngineStoreHandle<WorkspaceViewState, WorkspaceViewActions> {
  return defineStore({
    init: (): WorkspaceViewState => ({
      groupBy: 'workspace',
      orderBy: 'updated',
      groupExpansion: {},
      sessionOrderByAccount: {},
      archivedFilter: 'default',
    }),
    persist: 'squid.workspace.view.v5',
    actions: {
      setGroupBy: (d, mode: SessionGroupBy) => { d.groupBy = mode },
      setOrderBy: (d, mode: SessionOrderBy, initialOrders) => {
        if (mode === d.orderBy) return
        d.sessionOrderByAccount = mode === 'manual' ? copySessionOrders(initialOrders) : {}
        d.orderBy = mode
      },
      setGroupExpanded: (d, key: string, expanded: boolean) => { d.groupExpansion[key] = expanded },
      retainAccountKeys: (d, workspaceKeys: readonly string[]) => {
        const retained = new Set(workspaceKeys)
        d.groupExpansion = Object.fromEntries(
          Object.entries(d.groupExpansion).filter(([key]) => retained.has(key)),
        )
        d.sessionOrderByAccount = Object.fromEntries(
          Object.entries(d.sessionOrderByAccount).filter(([key]) => retained.has(key)),
        )
        if (d.workspaceColors !== undefined) {
          d.workspaceColors = Object.fromEntries(
            Object.entries(d.workspaceColors).filter(([key]) => retained.has(key)),
          )
        }
        if (d.pinnedWorkspaces !== undefined) d.pinnedWorkspaces = d.pinnedWorkspaces.filter(key => retained.has(key))
        if (d.mutedWorkspaces !== undefined) d.mutedWorkspaces = d.mutedWorkspaces.filter(key => retained.has(key))
        delete (d as WorkspaceViewState & { sessionUpdatedAtByAccount?: unknown }).sessionUpdatedAtByAccount
      },
      syncSessionOrders: (d, orders) => {
        if (d.orderBy !== 'manual') return
        Object.assign(d.sessionOrderByAccount, copySessionOrders(orders))
      },
      setSessionOrder: (d, accountKey, order, initialOrders) => {
        if (d.orderBy === 'updated') d.sessionOrderByAccount = copySessionOrders(initialOrders)
        else Object.assign(d.sessionOrderByAccount, copySessionOrders(initialOrders))
        d.orderBy = 'manual'
        d.sessionOrderByAccount[accountKey] = [...order]
      },
      pinSessionOrder: (d, sessionId, accountKeys, source) => {
        const selected = new Set(accountKeys)
        d.sessionOrderByAccount = Object.fromEntries(Object.entries(source.members).map(([key, members]) => {
          const order = reconcileManualOrder(members, d.sessionOrderByAccount[key], source.summaries, source.rowState)
          return [key, selected.has(key) ? [sessionId, ...order.filter(id => id !== sessionId)] : order]
        }))
      },
      setArchivedFilter: (d, filter: ArchivedFilter) => { d.archivedFilter = filter },
      setWorkspaceColor: (d, workspaceKey: string, color: WorkspaceColor | null) => {
        const rest = Object.entries(d.workspaceColors ?? {}).filter(([key]) => key !== workspaceKey)
        d.workspaceColors = Object.fromEntries(color === null || !WORKSPACE_COLORS.includes(color)
          ? rest
          : [...rest, [workspaceKey, color]])
      },
      setWorkspacePinned: (d, workspaceKey: string, pinned: boolean) => {
        const rest = (d.pinnedWorkspaces ?? []).filter(key => key !== workspaceKey)
        d.pinnedWorkspaces = pinned ? [...rest, workspaceKey] : rest
      },
      setDraftsOnly: (d, draftsOnly: boolean) => { d.draftsOnly = draftsOnly },
      setWorkspaceMuted: (d, workspaceKey: string, muted: boolean) => {
        const rest = (d.mutedWorkspaces ?? []).filter(key => key !== workspaceKey)
        d.mutedWorkspaces = muted ? [...rest, workspaceKey] : rest
      },
    },
  })
}

/** The bound write set of one viewing-store instance (what the UiWorkspace service drives). */
export type WorkspaceViewStoreActions = ReturnType<ReturnType<typeof createWorkspaceViewStore>['create']>['actions']
