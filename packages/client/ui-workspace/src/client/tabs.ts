/**
 * Open Session tabs (specs/client/0013): a pure, persisted list of Session
 * ids shown above the main panel. Pinned tabs lead; the order is the user's.
 * Only the active tab retains its Session; the others are ids rendered from
 * the Session list.
 */
import type { SessionId } from '@squidharness/squid-session/types'

/** Persisted tab state. */
export interface SessionTabsState {
  /** Open tabs in display order; pinned ids come first. */
  readonly ids: readonly SessionId[]
  /** Pinned tab ids, a subset of `ids`. */
  readonly pinned: readonly SessionId[]
  /** Recently closed tabs, most recent last, at most {@link CLOSED_TAB_LIMIT}. */
  readonly closed: readonly SessionId[]
}

/** How many closed tabs can be reopened. */
export const CLOSED_TAB_LIMIT = 20

/** Initial state: no tabs. */
export const EMPTY_TABS: SessionTabsState = { ids: [], pinned: [], closed: [] }

function withPinnedFirst(ids: readonly SessionId[], pinned: readonly SessionId[]): SessionId[] {
  const set = new Set(pinned)
  return [...ids.filter(id => set.has(id)), ...ids.filter(id => !set.has(id))]
}

/**
 * Show a Session in a tab: keep its place when already open, else insert it
 * right after the active tab (or at the end).
 * @param state - current tabs.
 * @param id - Session to show.
 * @param active - the tab that was active before, if any.
 * @returns next tabs; the same object when nothing changed.
 */
export function openTab(state: SessionTabsState, id: SessionId, active?: SessionId): SessionTabsState {
  if (state.ids.includes(id)) return state
  const after = active === undefined ? -1 : state.ids.indexOf(active)
  const at = after < 0 ? state.ids.length : Math.max(after + 1, state.pinned.length)
  const ids = [...state.ids.slice(0, at), id, ...state.ids.slice(at)]
  return { ...state, ids, closed: state.closed.filter(closed => closed !== id) }
}

/**
 * Close a tab and remember it for reopening.
 * @param state - current tabs.
 * @param id - tab to close.
 * @returns next tabs and the neighbor that should become active when `id` was active:
 * the tab to its right, else to its left.
 */
export function closeTab(state: SessionTabsState, id: SessionId): { state: SessionTabsState; neighbor: SessionId | undefined } {
  const index = state.ids.indexOf(id)
  if (index < 0) return { state, neighbor: undefined }
  const ids = state.ids.filter(open => open !== id)
  const neighbor = ids[index] ?? ids[index - 1]
  const closed = [...state.closed.filter(closed => closed !== id), id].slice(-CLOSED_TAB_LIMIT)
  return { state: { ids, pinned: state.pinned.filter(pinned => pinned !== id), closed }, neighbor }
}

/**
 * Close every tab except one, or every tab to the right of one.
 * @param state - current tabs.
 * @param keep - tab that stays open.
 * @param scope - `others` closes all but `keep`; `right` closes the tabs after it.
 * @returns next tabs with the closed ids remembered.
 */
export function closeTabs(state: SessionTabsState, keep: SessionId, scope: 'others' | 'right'): SessionTabsState {
  const index = state.ids.indexOf(keep)
  if (index < 0) return state
  const closing = scope === 'others' ? state.ids.filter(id => id !== keep) : state.ids.slice(index + 1)
  return closing.reduce((next, id) => closeTab(next, id).state, state)
}

/**
 * Move a tab within its group: pinned tabs stay before unpinned ones.
 * @param state - current tabs.
 * @param id - tab to move.
 * @param index - target position in the full list, clamped to the tab's group.
 * @returns next tabs.
 */
export function moveTab(state: SessionTabsState, id: SessionId, index: number): SessionTabsState {
  const from = state.ids.indexOf(id)
  if (from < 0) return state
  const pinned = state.pinned.includes(id)
  const min = pinned ? 0 : state.pinned.length
  const max = pinned ? state.pinned.length - 1 : state.ids.length - 1
  const to = Math.min(max, Math.max(min, Math.trunc(index)))
  if (to === from) return state
  const ids = state.ids.filter(open => open !== id)
  ids.splice(to, 0, id)
  return { ...state, ids }
}

/**
 * Pin or unpin a tab; pinned tabs move to the leading group.
 * @param state - current tabs.
 * @param id - open tab.
 * @param pinned - target state.
 * @returns next tabs.
 */
export function setTabPinned(state: SessionTabsState, id: SessionId, pinned: boolean): SessionTabsState {
  if (!state.ids.includes(id) || state.pinned.includes(id) === pinned) return state
  const nextPinned = pinned ? [...state.pinned, id] : state.pinned.filter(open => open !== id)
  return { ...state, pinned: nextPinned, ids: withPinnedFirst(state.ids, nextPinned) }
}

/**
 * Drop tabs and closed entries whose Session can no longer open.
 * @param state - current tabs.
 * @param openable - whether a Session still exists and is not archived.
 * @returns next tabs; the same object when nothing changed.
 */
export function pruneTabs(state: SessionTabsState, openable: (id: SessionId) => boolean): SessionTabsState {
  const ids = state.ids.filter(openable)
  const closed = state.closed.filter(openable)
  if (ids.length === state.ids.length && closed.length === state.closed.length) return state
  return { ids, pinned: state.pinned.filter(id => ids.includes(id)), closed }
}

/**
 * Take the most recently closed tab that can still open.
 * @param state - current tabs.
 * @param openable - whether a Session still exists and is not archived.
 * @returns next tabs and the Session to reopen, if any.
 */
export function popClosedTab(
  state: SessionTabsState,
  openable: (id: SessionId) => boolean,
): { state: SessionTabsState; id: SessionId | undefined } {
  const closed = [...state.closed]
  for (let id = closed.pop(); id !== undefined; id = closed.pop()) {
    if (openable(id) && !state.ids.includes(id)) return { state: { ...state, closed }, id }
  }
  return { state: { ...state, closed }, id: undefined }
}

/**
 * Normalize a persisted value that may come from an older build or be corrupt.
 * @param value - stored value.
 * @returns valid tabs.
 */
export function restoreTabs(value: unknown): SessionTabsState {
  if (typeof value !== 'object' || value === null) return EMPTY_TABS
  const record = value as Partial<Record<keyof SessionTabsState, unknown>>
  const list = (raw: unknown): SessionId[] => Array.isArray(raw)
    ? [...new Set(raw.filter((id): id is SessionId => typeof id === 'string' && id !== ''))]
    : []
  const ids = list(record.ids)
  const pinned = list(record.pinned).filter(id => ids.includes(id))
  return { ids: withPinnedFirst(ids, pinned), pinned, closed: list(record.closed).slice(-CLOSED_TAB_LIMIT) }
}
