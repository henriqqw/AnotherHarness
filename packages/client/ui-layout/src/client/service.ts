/**
 * LayoutController: the cross-plugin panel-action face behind ctx.layout.
 * Panel geometry and main-panel selection live in the root layout store;
 * the current-session selection lives with the runtime sessions service, and
 * the per-session active view dissolved into ui-conversation's session store
 * (its only consumer). What remains here is the contract other plugins'
 * apply worlds reach for panel transitions (main-panel selection and sidebar toggle,
 * right-panel show/hide from ui-sidebar-right) — writes stay inside the
 * store's declared action set, shared with the root registration.
 */
import type { BoundActions, HostObservable } from '@squidharness/squid-client-ui-slots'
import type { Branded } from '@squidharness/squid-brand'
import type { createLayoutStore } from './stores.ts'
import { MAIN_SPLIT_MAX_PANES, MAIN_SPLIT_MIN_RATIO } from './columns.ts'

/** Identity shared by a sidebar panel entry and its main-slot occupant. */
export type MainPanelId = Branded<'MainPanelId'>

/** Root-scoped navigation state exposed to panel-aware components. */
export interface PanelInfo {
  /** Selected global panel; null displays the current Conversation. */
  readonly activePanelId: MainPanelId | null
}

/** One side of the main split: the main view or the second seat. */
export type MainSplitSide = 'primary' | 'secondary'

/** Presentation of the second main seat (specs/client/0011, specs/client/0014). */
export interface MainSplitInfo {
  /** Whether the occupant shows a second Session beside the main one. */
  readonly shown: boolean
  /** Primary share of the centre column, clamped so both sides keep a minimum. */
  readonly ratio: number
  /** Side holding keyboard focus; shortcuts and the active tab follow it. */
  readonly focused: MainSplitSide
  /** Whether the frame is wide enough to show both sides; narrow frames show the focused side only. */
  readonly available: boolean
  /**
   * Most main panes the frame fits side by side (specs/client/0014): 1 while
   * `available` is false, else 2 to 4 by frame width. The occupant offers
   * another pane only below it; panes already shown stay when the frame narrows.
   */
  readonly capacity: number
}

/** Fixed limits of the main split, for occupants that lay panes inside the second seat. */
export interface MainSplitLimits {
  /** Most panes side by side, the main Session included (specs/client/0014). */
  readonly maxPanes: number
  /** Smallest share of the centre any pane keeps. */
  readonly minRatio: number
}

/** Split presentation before any occupant reports one. */
const NO_SPLIT: MainSplitInfo = { shown: false, ratio: 0.5, focused: 'primary', available: false, capacity: 1 }

/** The layout store's bound action set (framework-baked, draft params peeled). */
export type PanelActions = BoundActions<ReturnType<typeof createLayoutStore>>

/** Panel navigation and geometry actions exposed through ctx.layout. */
export interface ILayout {
  /** Selected central panel from the same root store used by `usePanelInfo`. */
  readonly panelInfo: HostObservable<PanelInfo>
  /**
   * Select a global central panel without changing the current Session.
   * @param panelId - registered main key, or null to show the Conversation.
   * @throws if the selected main key is not registered; preserves the current selection.
   */
  selectPanel(panelId: MainPanelId | null): void
  /**
   * Start an asynchronous navigation, superseding any earlier pending navigation.
   * @returns a signal aborted by the next navigation or layout disposal; check it before committing UI state.
   */
  beginNavigation(): AbortSignal
  /** Toggle the sidebar panel (closed ⟷ contract default width). */
  toggleSidebar(): void
  /**
   * Report the right panel's presentation without changing its expanded state.
   * @param track - whether the normal panel width reserves a grid track,
   *   including beneath a fullscreen overlay.
   * @param fullscreen - whether the panel covers the frame and hides its outer
   *   resize handle; independent of the underlying grid track.
   */
  openRightbar(track: boolean, fullscreen: boolean): void
  /** Report the right panel as hidden: no track, no handle. */
  closeRightbar(): void
  /** Second main seat presentation, including the focused side and narrow-frame availability. */
  readonly mainSplit: HostObservable<MainSplitInfo>
  /** Pane count and minimum share every occupant of the second seat respects. */
  readonly mainSplitLimits: MainSplitLimits
  /**
   * Report the second main seat as shown.
   * @param ratio - primary share of the centre column; clamped.
   * @param focused - side that takes focus.
   */
  openMainSplit(ratio: number, focused: MainSplitSide): void
  /** Report the second main seat as gone; focus returns to the primary side. */
  closeMainSplit(): void
  /**
   * Move focus to one side of a shown split; ignored while no split is shown.
   * @param side - side that takes focus.
   */
  focusMainSplit(side: MainSplitSide): void
}

/** Cross-plugin panel-action face (ctx.layout). */
export class LayoutController implements ILayout {
  private navigation = new AbortController()
  readonly mainSplitLimits: MainSplitLimits = { maxPanes: MAIN_SPLIT_MAX_PANES, minRatio: MAIN_SPLIT_MIN_RATIO }

  /**
   * @param panels - actions of the instance shared with the root entry.
   * @param hasMainPanel - checks the live main-slot registry for a panel id.
   * @param panelInfo - root store's shared central-panel selection source.
   * @param mainSplit - root store's second-seat presentation source.
   */
  constructor(
    private readonly panels: PanelActions,
    private readonly hasMainPanel: (id: MainPanelId) => boolean,
    readonly panelInfo: HostObservable<PanelInfo>,
    readonly mainSplit: HostObservable<MainSplitInfo> = { getSnapshot: () => NO_SPLIT, subscribe: () => () => {} },
  ) {}

  /** Select a global panel or return to the Conversation. */
  selectPanel(panelId: MainPanelId | null): void {
    if (panelId !== null && !this.hasMainPanel(panelId)) {
      throw new Error(`layout.selectPanel: main panel "${panelId}" is not registered`)
    }
    this.navigation.abort()
    this.panels.selectPanel(panelId)
  }

  /** @returns the new pending navigation's cancellation signal. */
  beginNavigation(): AbortSignal {
    this.navigation.abort()
    this.navigation = new AbortController()
    return this.navigation.signal
  }

  /** Invalidate pending navigations when the layout owner is unloaded. */
  dispose(): void {
    this.navigation.abort()
  }

  /** Toggle the sidebar panel (closed ⟷ contract default width). */
  toggleSidebar(): void {
    this.panels.toggleSidebar()
  }

  /** Report the right panel's track and fullscreen presentation. */
  openRightbar(track: boolean, fullscreen: boolean): void {
    this.panels.openRightbar(track, fullscreen)
  }

  /** Report the right panel as hidden: no track, no handle. */
  closeRightbar(): void {
    this.panels.closeRightbar()
  }

  /** Report the second main seat as shown. */
  openMainSplit(ratio: number, focused: MainSplitSide): void {
    this.panels.openMainSplit(ratio, focused)
  }

  /** Report the second main seat as gone. */
  closeMainSplit(): void {
    this.panels.closeMainSplit()
  }

  /** Move focus to one side of a shown split. */
  focusMainSplit(side: MainSplitSide): void {
    this.panels.focusMainSplit(side)
  }
}
