/**
 * Open Session tabs across the top of the centre column (specs/client/0013).
 * Every tab is a light id rendered from the Session list; only the active one
 * is retained by the main view. Status comes from the unified Session status:
 * a braille spinner while running, `!` while it waits for the user, a red dot
 * when it finished unseen.
 */
import { memo, useCallback, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react'
import clsx from 'clsx'
import { Menu, StateDot, type MenuEntry } from '@squidharness/squid-client-ui-primitives'
import type { SessionId } from '@squidharness/squid-session/types'
import type { SessionTabBarProps } from '../contract/slots.ts'
import { workspaceInitial } from '../tree.ts'
import { SESSION_DRAG_TYPE } from '../split/model.ts'
import css from './SessionTabBar.module.css'

/** Visible status of one tab, most urgent first. */
export type TabStatus = 'waiting' | 'running' | 'unread' | 'idle'

/** One rendered tab. */
export interface TabView {
  readonly id: SessionId
  readonly title: string
  readonly initial: string
  readonly workspaceTitle: string | undefined
  readonly pinned: boolean
  readonly active: boolean
  /** Shown in one pane of a split (specs/client/0011, specs/client/0014). */
  readonly visible: boolean
  readonly status: TabStatus
  /** The Session holds an unsent composer draft (specs/client/0010). */
  readonly draft: boolean
}

/** The open Session tab strip. */
export const SessionTabBar = memo(function SessionTabBar({
  useTabs, useSplit, useSessions, useSessionStatus, useWorkspaces, usePanelInfo, useDrafts,
  activate, close, closeMany, move, setPinned, startSession, copyId, canOpenToSide, openToSide, t,
}: SessionTabBarProps) {
  const tabs = useTabs(state => state)
  const list = useSessions(state => state)
  const statuses = useSessionStatus(state => state)
  const workspaces = useWorkspaces(state => state.items)
  const panelActive = usePanelInfo(info => info.activePanelId !== null)
  const drafts = useDrafts(value => value)
  // With a split (specs/client/0011, specs/client/0014) the active tab is the
  // focused pane's, and every other pane's tab is marked visible.
  const references = useSplit(state => state.references)
  const focusedPane = useSplit(state => state.focused)
  const mainId = Object.values(list.byId).find(session => (session.retainedBy.mainView ?? 0) > 0)?.id
  const activeId = panelActive ? undefined : focusedPane > 0 ? references[focusedPane - 1]?.sessionId : mainId
  const splitIds = useMemo(
    () => panelActive || references.length === 0 ? [] : [mainId, ...references.map(reference => reference.sessionId)],
    [panelActive, references, mainId],
  )

  const views = useMemo((): TabView[] => tabs.ids.flatMap((id) => {
    const summary = list.byId[id]
    if (summary === undefined) return []
    const workspace = workspaces.find(item => item.sessionIds.includes(id))
    const status = statuses.get(id)
    const running = status?.running ?? summary.running
    const tabStatus: TabStatus = status?.pendingInteraction !== undefined ? 'waiting'
      : running ? 'running'
        : status?.completionUnread === true && id !== activeId ? 'unread' : 'idle'
    const workspaceTitle = workspace?.title ?? workspace?.path
    return [{
      id,
      title: summary.blank ? t('tabs.new') : summary.displayTitle,
      initial: workspaceInitial(workspaceTitle),
      workspaceTitle,
      pinned: tabs.pinned.includes(id),
      active: id === activeId,
      visible: splitIds.includes(id),
      status: tabStatus,
      draft: drafts[id] !== undefined,
    }]
  }), [tabs, list.byId, workspaces, statuses, activeId, drafts, splitIds, t])

  const [menu, setMenu] = useState<{ id: SessionId; x: number; y: number } | null>(null)
  const [dragging, setDragging] = useState<SessionId | null>(null)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const stripRef = useRef<HTMLDivElement>(null)

  const focusTab = (index: number) => {
    const buttons = stripRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')
    /* v8 ignore next -- keyboard events come from a rendered tab, so the strip holds at least that tab */
    if (buttons === undefined || buttons.length === 0) return
    buttons[(index + buttons.length) % buttons.length]?.focus()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number, id: SessionId) => {
    if (event.key === 'ArrowRight') { event.preventDefault(); focusTab(index + 1) }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); focusTab(index - 1) }
    else if (event.key === 'Home') { event.preventDefault(); focusTab(0) }
    else if (event.key === 'End') { event.preventDefault(); focusTab(views.length - 1) }
    else if (event.key === 'Delete') { event.preventDefault(); close(id) }
  }
  const onAuxClick = (event: MouseEvent, id: SessionId) => {
    if (event.button !== 1) return
    event.preventDefault()
    close(id)
  }
  const onContextMenu = (event: MouseEvent, id: SessionId) => {
    event.preventDefault()
    setMenu({ id, x: event.clientX, y: event.clientY })
  }
  const onDragStart = (event: DragEvent, id: SessionId) => {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', id)
    // The main area's drop zones open the Session in a pane (specs/client/0014).
    event.dataTransfer.setData(SESSION_DRAG_TYPE, id)
    setDragging(id)
  }
  const onDrop = (event: DragEvent, index: number) => {
    event.preventDefault()
    if (dragging !== null) move(dragging, index)
    setDragging(null)
  }

  const menuView = menu === null ? undefined : views.find(view => view.id === menu.id)
  const menuItems = useMemo((): MenuEntry[] => menuView === undefined ? [] : [
    { id: 'close', label: t('tabs.close') },
    { id: 'closeOthers', label: t('tabs.closeOthers'), disabled: views.length < 2 },
    { id: 'closeRight', label: t('tabs.closeRight'), disabled: views.at(-1)?.id === menuView.id },
    { type: 'separator', id: 'sep-1' },
    { id: 'pin', label: menuView.pinned ? t('tabs.unpin') : t('tabs.pin') },
    { id: 'openToSide', label: t('split.openToSide'), disabled: !canOpenToSide(menuView.id) },
    { id: 'copyId', label: t('tabs.copyId') },
  ], [menuView, views, canOpenToSide, t])
  const onMenuSelect = useCallback((action: string) => {
    /* v8 ignore next -- the menu is open only while its tab is listed */
    if (menuView === undefined) return
    const id = menuView.id
    if (action === 'close') close(id)
    else if (action === 'closeOthers') closeMany(id, 'others')
    else if (action === 'closeRight') closeMany(id, 'right')
    else if (action === 'pin') setPinned(id, !menuView.pinned)
    else if (action === 'copyId') copyId(id)
    // 'openToSide' is the only menu entry left.
    else openToSide(id)
    setMenu(null)
  }, [menuView, close, closeMany, setPinned, copyId, openToSide])

  const statusLabel = useCallback((status: TabStatus): string | undefined => status === 'waiting' ? t('tabs.waiting')
    : status === 'running' ? t('tabs.running') : status === 'unread' ? t('tabs.unread') : undefined, [t])
  // Narrow columns swap the strip for one switcher (CSS container query); its
  // menu lists every tab with its status mark, the active one first-marked.
  const switcherItems = useMemo((): MenuEntry[] => views.map((view) => {
    const label = statusLabel(view.status)
    return {
      id: view.id,
      label: (
        <span className={clsx(css.switcherRow, view.active && css.switcherActive)}>
          <span className={css.title}>{view.title}</span>
          <TabStatusGlyph status={view.status} />
          {label !== undefined && <span className={css.visuallyHidden}>, {label}</span>}
          {view.active && <span className={css.visuallyHidden}>, {t('tabs.current')}</span>}
        </span>
      ),
      icon: <span className={clsx(css.glyph, view.active && css.glyphActive)} data-initial={view.initial} aria-hidden="true" />,
    }
  }), [views, statusLabel, t])

  if (views.length === 0) return null

  return (
    <div className={css.bar} data-session-tabs>
      <Menu
        open={switcherOpen}
        anchor={(() => {
          const index = views.findIndex(view => view.active)
          const current = views[index]
          return (
            <button
              type="button"
              className={css.switcher}
              aria-haspopup="menu"
              aria-expanded={switcherOpen}
              aria-label={t('tabs.switch')}
              onClick={() => { setSwitcherOpen(open => !open) }}
            >
              <span className={css.count} aria-hidden="true">[{index === -1 ? '-' : index + 1}/{views.length}]</span>
              <span className={css.title}>{current?.title ?? t('tabs.switch')}</span>
              {current !== undefined && <TabStatusGlyph status={current.status} />}
              <span className={css.caret} aria-hidden="true">▾</span>
            </button>
          )
        })()}
        items={switcherItems}
        onSelect={(id) => { setSwitcherOpen(false); activate(id as SessionId) }}
        onClose={() => { setSwitcherOpen(false) }}
        portal
        dense
        autoFocus
      />
      <div ref={stripRef} className={css.strip} role="tablist" aria-label={t('tabs.aria')} aria-orientation="horizontal">
        {views.map((view, index) => {
          const label = statusLabel(view.status)
          return (
            <div
              key={view.id}
              className={clsx(css.tab, view.active && css.active, view.pinned && css.pinned, dragging === view.id && css.dragging)}
              data-tab-id={view.id}
              data-tab-status={view.status}
              data-tab-visible={(view.visible && !view.active) || undefined}
              draggable
              onDragStart={(event) => { onDragStart(event, view.id) }}
              onDragOver={(event) => { if (dragging !== null) event.preventDefault() }}
              onDrop={(event) => { onDrop(event, index) }}
              onDragEnd={() => { setDragging(null) }}
              onAuxClick={(event) => { onAuxClick(event, view.id) }}
              onContextMenu={(event) => { onContextMenu(event, view.id) }}
            >
              <button
                type="button"
                role="tab"
                className={css.select}
                aria-selected={view.active}
                tabIndex={view.active || (activeId === undefined && index === 0) ? 0 : -1}
                title={[view.title, view.workspaceTitle, label, view.draft ? t('draft.mark') : undefined].filter(Boolean).join(' · ')}
                onClick={() => { activate(view.id) }}
                onKeyDown={(event) => { onKeyDown(event, index, view.id) }}
              >
                <span className={css.glyph} data-initial={view.initial} aria-hidden="true" />
                <span className={css.title}>{view.title}</span>
                {view.draft && <span className={css.draftMark} aria-hidden="true" data-draft-mark />}
                <TabStatusGlyph status={view.status} />
                {label !== undefined && <span className={css.visuallyHidden}>, {label}</span>}
                {view.draft && <span className={css.visuallyHidden}>, {t('draft.mark')}</span>}
                {view.pinned && <span className={css.visuallyHidden}>, {t('tabs.pinned')}</span>}
              </button>
              {!view.pinned && (
                <button
                  type="button"
                  className={css.close}
                  aria-label={`${t('tabs.close')}: ${view.title}`}
                  tabIndex={-1}
                  onClick={() => { close(view.id) }}
                >×</button>
              )}
            </div>
          )
        })}
      </div>
      <button type="button" className={css.add} aria-label={t('tabs.new')} title={t('tabs.new')} onClick={startSession}>+</button>
      <Menu
        open={menu !== null && menuView !== undefined}
        anchor={<span className={css.menuAnchor} />}
        items={menuItems}
        onSelect={onMenuSelect}
        onClose={() => { setMenu(null) }}
        portal
        dense
        autoFocus
        /* v8 ignore next -- the menu measures its anchor only while open, which requires a menu position */
        getAnchorRect={() => menu === null ? null : new DOMRect(menu.x, menu.y, 0, 0)}
      />
    </div>
  )
})

function TabStatusGlyph({ status }: { status: TabStatus }) {
  if (status === 'running') return <StateDot state="ongoing" size={12} className={css.status} />
  if (status === 'waiting') return <span className={clsx(css.status, css.waiting)} aria-hidden="true">!</span>
  if (status === 'unread') return <span className={clsx(css.status, css.unread)} aria-hidden="true" />
  return null
}
