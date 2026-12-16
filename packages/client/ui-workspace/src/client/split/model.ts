/**
 * Pure split-view arithmetic and the stored split's parsing (specs/client/0014):
 * pane shares, divider moves, and the browser-storage record, including the
 * two-pane predecessor (specs/client/0011).
 */
import { clampSizes, dividerSizes } from '@squidharness/squid-client-ui-dockkit'
import type { MainSplitLimits } from '@squidharness/squid-client-ui-layout/client'
import type { SessionId } from '@squidharness/squid-session/types'

/**
 * Drag data type naming a Session id. Session rows and tabs put it on every
 * drag; the main area's drop zones accept only drags that carry it.
 */
export const SESSION_DRAG_TYPE = 'application/x-squid-session'

/** Split view kept in browser storage so a reload brings it back. */
export interface SavedSplit {
  /** Sessions beside the main one, left to right; empty while one column shows. */
  readonly sessions: readonly SessionId[]
  /** Focused pane: 0 is the main Session, n ≥ 1 is `sessions[n - 1]`. */
  readonly focused: number
  /** Primary pane share of the main area. */
  readonly ratio: number
  /** Shares of the panes beside the main one within the second seat, one per Session, summing to 1. */
  readonly sizes: readonly number[]
}

/** The stored split while the main area shows one column. */
export const NO_SAVED_SPLIT: SavedSplit = { sessions: [], focused: 0, ratio: 0.5, sizes: [] }

/**
 * Equal shares.
 * @param count - number of panes.
 * @returns `count` shares of `1 / count`.
 */
export function equalSizes(count: number): number[] {
  return Array.from({ length: count }, () => 1 / count)
}

/**
 * Every pane's share of the main area.
 * @param ratio - primary pane share.
 * @param sizes - shares of the other panes within the second seat.
 * @returns the primary share followed by each other pane's share of the whole.
 */
export function paneShares(ratio: number, sizes: readonly number[]): number[] {
  return [ratio, ...sizes.map(size => size * (1 - ratio))]
}

/**
 * Move the divider after one pane, keeping every pane at the split minimum.
 * @param ratio - primary pane share.
 * @param sizes - shares of the other panes within the second seat.
 * @param index - pane before the divider: 0 is the main pane.
 * @param delta - share of the main area the divider travels; positive moves it right.
 * @param minRatio - smallest share of the main area any pane keeps.
 * @returns the new primary share and second-seat shares.
 */
export function resizePanes(
  ratio: number, sizes: readonly number[], index: number, delta: number, minRatio: number,
): { ratio: number; sizes: number[] } {
  const [primary = ratio, ...rest] = clampSizes(dividerSizes(paneShares(ratio, sizes), index, delta), minRatio)
  const total = rest.reduce((sum, size) => sum + size, 0)
  return { ratio: primary, sizes: rest.map(size => size / total) }
}

/**
 * Read a stored split: the current record, or the two-pane predecessor
 * (`{ secondary?, focused: 'primary' | 'secondary', ratio }`). Anything
 * unreadable falls back to one column; unknown or repeated Sessions and extra
 * panes are dropped, and sizes that do not match the Sessions become equal.
 * @param value - parsed JSON from browser storage.
 * @param limits - the frame's pane limit; Sessions beyond it are dropped.
 * @returns a well-formed stored split.
 */
export function parseSavedSplit(value: unknown, limits: Pick<MainSplitLimits, 'maxPanes'>): SavedSplit {
  if (typeof value !== 'object' || value === null) return NO_SAVED_SPLIT
  const record = value as Record<string, unknown>
  const ratio = typeof record['ratio'] === 'number' && Number.isFinite(record['ratio']) ? record['ratio'] : NO_SAVED_SPLIT.ratio
  const legacy = !('sessions' in record)
  const candidates = legacy ? [record['secondary']] : Array.isArray(record['sessions']) ? record['sessions'] : []
  const sessions = [...new Set(candidates.filter((id): id is SessionId => typeof id === 'string' && id !== ''))]
    .slice(0, limits.maxPanes - 1)
  const focusedValue = legacy ? (record['focused'] === 'secondary' ? 1 : 0) : record['focused']
  const focused = typeof focusedValue === 'number' && Number.isInteger(focusedValue)
    && focusedValue >= 0 && focusedValue <= sessions.length ? focusedValue : 0
  return { sessions, focused, ratio, sizes: storedSizes(record['sizes'], sessions.length) }
}

/** Stored second-seat shares scaled to sum to 1, or equal shares when they do not fit `count` panes. */
function storedSizes(value: unknown, count: number): number[] {
  if (!Array.isArray(value) || value.length !== count
    || !value.every((size): size is number => typeof size === 'number' && Number.isFinite(size) && size > 0)) {
    return equalSizes(count)
  }
  const total = value.reduce((sum, size) => sum + size, 0)
  return value.map(size => size / total)
}
