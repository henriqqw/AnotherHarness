/**
 * Normal column geometry: the right column shrinks, then loses its track,
 * before the center drops below its minimum. The sidebar never concedes here;
 * AppFrame supplies its effective preference after responsive collapse.
 */

/** Resolved widths for one frame. */
export interface Columns { sidebar: number; center: number; rightbar: number }

/** Center width protected while the normal right column is open. */
export const CENTER_MIN = 400
/** Sidebar drag clamp floor. */
export const SIDEBAR_MIN = 264
/** Sidebar drag clamp ceiling. */
export const SIDEBAR_MAX = 420
/** Sidebar width before any user drag. */
export const SIDEBAR_DEFAULT = 280
/** Closed-sidebar rail: a 24px icon column between 16px horizontal paddings. */
export const SIDEBAR_COLLAPSED = 56
/** Viewport width below which the sidebar auto-collapses to the rail (deepsuite
 * LG breakpoint); a manual toggle below it re-expands over the squeezed center
 * (stores.ts narrowExpanded). */
export const SIDEBAR_AUTO_COLLAPSE = 1024
/** Frame width below which the main split shows only its focused side (specs/client/0011). */
export const MAIN_SPLIT_MIN = 1024
/** Smallest share of the centre either split side keeps. */
export const MAIN_SPLIT_MIN_RATIO = 0.2
/** Most panes the main area shows side by side: the main Session and three more (specs/client/0014). */
export const MAIN_SPLIT_MAX_PANES = 4
/** Frame width each main pane needs before one more pane is offered (specs/client/0014). */
export const MAIN_PANE_MIN = 440
/**
 * How many main panes fit a frame side by side.
 * @param width - frame width in px.
 * @returns 1 below `MAIN_SPLIT_MIN`, else one pane per `MAIN_PANE_MIN`, from 2 up to `MAIN_SPLIT_MAX_PANES`.
 */
export function mainSplitCapacity(width: number): number {
  if (!(width >= MAIN_SPLIT_MIN)) return 1
  return Math.min(MAIN_SPLIT_MAX_PANES, Math.max(2, Math.floor(width / MAIN_PANE_MIN)))
}
/**
 * Clamp a primary-side split share so both sides keep their minimum.
 * @param ratio - requested primary share of the centre column.
 * @returns the clamped share; a non-finite request falls back to half.
 */
export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5
  return Math.min(1 - MAIN_SPLIT_MIN_RATIO, Math.max(MAIN_SPLIT_MIN_RATIO, ratio))
}
/** Right column drag clamp floor. */
export const RIGHTBAR_MIN = 300
/** Maximum normal right panel width as a fraction of the frame. */
export const RIGHTBAR_MAX_RATIO = 0.7
/** First-open right panel preference as a fraction of the frame. */
export const RIGHTBAR_DEFAULT_RATIO = 0.45

/**
 * Clamp a panel width into its contract range.
 * @param px - requested width.
 * @param min - range lower bound.
 * @param max - range upper bound.
 * @returns the clamped width.
 */
export function clampWidth(px: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(px)))
}

/**
 * Solve the three column widths for one viewport frame.
 * @param viewport - available frame width in px.
 * @param sidebar - sidebar width preference in px (0 = closed).
 * @param rightbar - requested right panel width in px (0 = no track).
 * @param collapsedWidth - track width of the closed sidebar; the default keeps
 *   the icon rail, 0 hides the column entirely (macOS desktop).
 * @returns actual widths after shrinking or removing the right track; only
 *   without that track may the center fall below its minimum, down to zero.
 */
export function computeColumns(viewport: number, sidebar: number, rightbar: number, collapsedWidth = SIDEBAR_COLLAPSED): Columns {
  const s = sidebar === 0 ? collapsedWidth : clampWidth(sidebar, SIDEBAR_MIN, SIDEBAR_MAX)
  const available = viewport - s - CENTER_MIN
  const r = rightbar === 0 || available < RIGHTBAR_MIN
    ? 0
    : Math.min(available, clampWidth(rightbar, RIGHTBAR_MIN, viewport * RIGHTBAR_MAX_RATIO))
  return { sidebar: s, center: Math.max(0, viewport - s - r), rightbar: r }
}
