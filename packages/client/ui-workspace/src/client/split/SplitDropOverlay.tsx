/**
 * Drop zones over the main area while a Session drag is in flight
 * (specs/client/0014). A drag carrying `SESSION_DRAG_TYPE` (a Session row or
 * tab) shows, over every visible main pane, a replace zone and, while the
 * frame fits another pane, an insert strip along the pane's right edge.
 * Dropping on the strip opens the Session in a new pane after that pane;
 * dropping on the replace zone shows it in that pane. A Session already on
 * screen only takes focus; an id this client does not list is ignored. The zones carry `data-split-drop`, which the
 * sidebar reads to drop its row insertion marker, so the drop never reorders
 * the sidebar.
 */
import { useEffect, useState, type DragEvent as ReactDragEvent } from 'react'
import clsx from 'clsx'
import type { MainSplitInfo } from '@squidharness/squid-client-ui-layout/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { SessionId } from '@squidharness/squid-session/types'
import type { SessionSplitView } from '../navigation.ts'
import { SESSION_DRAG_TYPE } from './model.ts'
import css from './SplitDropOverlay.module.css'

/** Widest insert strip, in px. */
const STRIP_MAX = 160
/** Insert strip width as a share of its pane. */
const STRIP_SHARE = 0.3

/** Split sources and the two drop actions supplied by the registration. */
export interface SplitDropOverlayInjected {
  hooks: {
    /** Live split view: the pane count. */
    split: HostObservable<SessionSplitView>
    /** The frame's split presentation: how many panes fit. */
    frame: HostObservable<MainSplitInfo>
  }
  /**
   * Open a Session in a new pane.
   * @param sessionId - dropped Session.
   * @param pane - position of the new pane: 1 is right of the main pane.
   */
  openToSide: (sessionId: SessionId, pane: number) => void
  /**
   * Show a Session in an existing pane.
   * @param sessionId - dropped Session.
   * @param pane - target pane: 0 is the main pane.
   */
  showInPane: (sessionId: SessionId, pane: number) => void
}

/** Full props of the drop overlay entry in `shell.overlay`. */
export type SplitDropOverlayProps =
  PropsRuntime<'shell.overlay'>
  & PropsLocale<'workspace'>
  & InjectFace<SplitDropOverlayInjected>

/** One visible main pane and its viewport rectangle at drag start. */
interface MeasuredPane {
  readonly pane: number
  readonly rect: DOMRect
}

/**
 * Whether a drag carries a Session id.
 * @param event - native or React drag event.
 * @returns true when its data types include `SESSION_DRAG_TYPE`.
 */
export function carriesSession(event: { dataTransfer: DataTransfer | null }): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes(SESSION_DRAG_TYPE)
}

/** The visible main panes: the main pane unless hidden, then the split panes the seat marks. */
function measurePanes(): MeasuredPane[] {
  const row = document.querySelector('[data-main-row]')
  if (row === null) return []
  const panes: MeasuredPane[] = []
  const primary = row.querySelector<HTMLElement>('[data-main-side="primary"]')
  if (primary !== null && !primary.hidden) panes.push({ pane: 0, rect: primary.getBoundingClientRect() })
  for (const element of row.querySelectorAll<HTMLElement>('[data-split-pane]')) {
    panes.push({ pane: Number(element.dataset['splitPane']), rect: element.getBoundingClientRect() })
  }
  return panes
}

/**
 * Render the drop zones while a Session drag is in flight.
 * @param props - split sources, drop actions, and localized copy.
 * @returns the zones, or nothing outside a Session drag.
 */
export function SplitDropOverlay({ useSplit, useFrame, useSessions, openToSide, showInPane, t }: SplitDropOverlayProps) {
  const known = useSessions(state => state.byId)
  const paneCount = useSplit(state => state.references.length + 1)
  const capacity = useFrame(state => state.capacity)
  const [panes, setPanes] = useState<readonly MeasuredPane[] | null>(null)
  const [hot, setHot] = useState<string | null>(null)
  useEffect(() => {
    const begin = (event: DragEvent): void => {
      if (carriesSession(event)) setPanes(current => current ?? measurePanes())
    }
    const end = (): void => {
      setPanes(null)
      setHot(null)
    }
    document.addEventListener('dragenter', begin)
    document.addEventListener('dragend', end)
    document.addEventListener('drop', end)
    return () => {
      document.removeEventListener('dragenter', begin)
      document.removeEventListener('dragend', end)
      document.removeEventListener('drop', end)
    }
  }, [])
  if (panes === null) return null
  const insertable = paneCount < capacity
  const accept = (event: ReactDragEvent, key: string): void => {
    if (!carriesSession(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    setHot(key)
  }
  const zone = (key: string, drop: (sessionId: SessionId) => void) => ({
    'data-split-drop': key,
    'data-hot': hot === key || undefined,
    onDragEnter: (event: ReactDragEvent) => { accept(event, key) },
    onDragOver: (event: ReactDragEvent) => { accept(event, key) },
    onDragLeave: () => { setHot(current => current === key ? null : current) },
    onDrop: (event: ReactDragEvent) => {
      event.preventDefault()
      const sessionId = event.dataTransfer.getData(SESSION_DRAG_TYPE)
      setPanes(null)
      setHot(null)
      // Drag data crosses windows: only a Session this client lists is shown.
      if (known[sessionId as SessionId] !== undefined) drop(sessionId as SessionId)
    },
  })
  return (
    <>
      {panes.map(({ pane, rect }) => {
        const strip = insertable ? Math.min(STRIP_MAX, rect.width * STRIP_SHARE) : 0
        return [
          <div
            key={`replace:${String(pane)}`}
            className={css.zone}
            style={{ left: rect.left, top: rect.top, width: rect.width - strip, height: rect.height }}
            {...zone(`replace:${String(pane)}`, (sessionId) => { showInPane(sessionId, pane) })}
          >
            <span className={css.label}>{t('split.drop.replace')}</span>
          </div>,
          insertable && (
            <div
              key={`insert:${String(pane)}`}
              className={clsx(css.zone, css.strip)}
              style={{ left: rect.right - strip, top: rect.top, width: strip, height: rect.height }}
              {...zone(`insert:${String(pane)}`, (sessionId) => { openToSide(sessionId, pane + 1) })}
            >
              <span className={css.label}>{t('split.drop.insert')}</span>
            </div>
          ),
        ]
      })}
    </>
  )
}
