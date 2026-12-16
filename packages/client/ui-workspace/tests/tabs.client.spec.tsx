// @vitest-environment jsdom
/** Open Session tabs: the pure tab list and the tab strip (specs/client/0013). */
import { cleanup, fireEvent, render, within, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import type { SessionListState, SessionSummary } from '@squidharness/squid-api-session-controller/client'
import type { WorkspaceSnapshot } from '@squidharness/squid-api-workspace-controller/client'
import type { SessionStatus } from '@squidharness/squid-client-ui-session/client'
import type { SessionId } from '@squidharness/squid-session/types'
import {
  CLOSED_TAB_LIMIT, closeTab, closeTabs, EMPTY_TABS, moveTab, openTab, popClosedTab, pruneTabs, restoreTabs, setTabPinned,
  type SessionTabsState,
} from '../src/client/tabs.ts'
import { SessionTabBar } from '../src/client/tabs/SessionTabBar.tsx'
import { workspaceInitial } from '../src/client/tree.ts'
import { en } from '../src/client/locales.ts'

const sid = (id: string) => id as SessionId
const tabs = (ids: string[], pinned: string[] = [], closed: string[] = []): SessionTabsState => ({
  ids: ids.map(sid), pinned: pinned.map(sid), closed: closed.map(sid),
})

afterEach(cleanup)

describe('tab list', () => {
  it('inserts after the active tab, after the pinned group, and keeps an open tab in place', () => {
    expect(openTab(EMPTY_TABS, sid('a')).ids).toEqual(['a'])
    expect(openTab(tabs(['a', 'b']), sid('c'), sid('a')).ids).toEqual(['a', 'c', 'b'])
    expect(openTab(tabs(['p', 'a'], ['p']), sid('c'), sid('p')).ids).toEqual(['p', 'c', 'a'])
    const state = tabs(['a', 'b'])
    expect(openTab(state, sid('b'), sid('a'))).toBe(state)
    expect(openTab(tabs(['a'], [], ['b']), sid('b')).closed).toEqual([])
  })

  it('closes to the right neighbor, else the left one, and remembers a bounded history', () => {
    expect(closeTab(tabs(['a', 'b', 'c']), sid('b'))).toEqual({ state: tabs(['a', 'c'], [], ['b']), neighbor: 'c' })
    expect(closeTab(tabs(['a', 'b']), sid('b')).neighbor).toBe('a')
    expect(closeTab(tabs(['a']), sid('a')).neighbor).toBeUndefined()
    expect(closeTab(tabs(['a']), sid('x')).state).toEqual(tabs(['a']))
    const full = tabs(['a'], [], Array.from({ length: CLOSED_TAB_LIMIT }, (_, index) => `c${String(index)}`))
    expect(closeTab(full, sid('a')).state.closed).toHaveLength(CLOSED_TAB_LIMIT)
    expect(closeTab(full, sid('a')).state.closed.at(-1)).toBe('a')
  })

  it('closes other tabs or the tabs to the right', () => {
    expect(closeTabs(tabs(['a', 'b', 'c']), sid('b'), 'others').ids).toEqual(['b'])
    expect(closeTabs(tabs(['a', 'b', 'c']), sid('a'), 'right')).toEqual(tabs(['a'], [], ['b', 'c']))
  })

  it('moves tabs within their pinned or unpinned group', () => {
    expect(moveTab(tabs(['a', 'b', 'c']), sid('c'), 0).ids).toEqual(['c', 'a', 'b'])
    expect(moveTab(tabs(['p', 'a', 'b'], ['p']), sid('b'), 0).ids).toEqual(['p', 'b', 'a'])
    expect(moveTab(tabs(['p', 'q', 'a'], ['p', 'q']), sid('p'), 9).ids).toEqual(['q', 'p', 'a'])
  })

  it('moves pinned tabs into the leading group', () => {
    const pinned = setTabPinned(tabs(['a', 'b', 'c']), sid('c'), true)
    expect(pinned).toEqual(tabs(['c', 'a', 'b'], ['c']))
    expect(setTabPinned(pinned, sid('c'), false)).toEqual(tabs(['c', 'a', 'b']))
  })

  it('prunes Sessions that cannot open and reopens the newest that can', () => {
    expect(pruneTabs(tabs(['a', 'b'], ['b'], ['c']), id => id !== 'b' && id !== 'c')).toEqual(tabs(['a']))
    expect(popClosedTab(tabs(['a'], [], ['b', 'gone', 'a']), id => id !== 'gone')).toEqual({ state: tabs(['a']), id: 'b' })
  })

  it('AC-3 restores only well-formed persisted tabs', () => {
    expect(restoreTabs(null)).toEqual(EMPTY_TABS)
    expect(restoreTabs({ ids: ['a', 'b', 'b', 3, ''], pinned: ['b', 'z'], closed: 'x' })).toEqual(tabs(['b', 'a'], ['b']))
  })

  it('takes the first letter of a Workspace name for the glyph', () => {
    expect(workspaceInitial('/home/me/dotfiles')).toBe('D')
    expect(workspaceInitial('C:\\code\\_site')).toBe('S')
    expect(workspaceInitial(undefined)).toBe('·')
  })
})

function summary(id: string, overrides: Partial<SessionSummary> = {}): SessionSummary {
  return { id: sid(id), displayTitle: `Title ${id}`, running: false, blank: false, updatedAt: 0, retainedBy: {}, ...overrides }
}

function bar(options: {
  state: SessionTabsState
  sessions: SessionSummary[]
  statuses?: [string, Partial<SessionStatus>][]
  drafts?: Record<string, string>
  untitled?: boolean
}) {
  const list: SessionListState = {
    ids: options.sessions.map(item => item.id),
    byId: Object.fromEntries(options.sessions.map(item => [item.id, item])),
    phase: 'ready',
    projectionsBySession: {},
  }
  const statuses = new Map(options.statuses?.map(([id, status]) => [sid(id), {
    running: undefined, pendingInteraction: undefined, completionUnread: false, ...status,
  }]))
  const workspaces = { items: [{
    workspaceId: 'w', path: '/w/dotfiles', title: options.untitled === true ? undefined : 'dotfiles', sessionIds: options.sessions.map(item => item.id),
  }] } as unknown as WorkspaceSnapshot
  const hook = <T,>(value: T) => (selector: (state: T) => unknown) => selector(value)
  const actions = {
    activate: vi.fn(), close: vi.fn(), closeMany: vi.fn(), move: vi.fn(), setPinned: vi.fn(), startSession: vi.fn(), copyId: vi.fn(),
    canOpenToSide: vi.fn(() => true), openToSide: vi.fn(),
  }
  const props = {
    ...actions,
    useTabs: hook(options.state),
    useSplit: hook({ references: [], focused: 0, sizes: [] }),
    useSessions: hook(list),
    useSessionStatus: hook(statuses),
    useWorkspaces: hook(workspaces),
    usePanelInfo: hook({ activePanelId: null }),
    useDrafts: hook(options.drafts ?? {}),
    t: makeTranslate(en),
  } as unknown as Parameters<typeof SessionTabBar>[0]
  return { view: render(<SessionTabBar {...props} />), actions }
}

/** Drag data a tab writes; jsdom has no DataTransfer. */
function tabDrag() {
  return { effectAllowed: '', dropEffect: '', setData: vi.fn() }
}

describe('SessionTabBar', () => {
  it('renders nothing without tabs', () => {
    const { view } = bar({ state: EMPTY_TABS, sessions: [] })
    expect(view.container.innerHTML).toBe('')
  })

  it('AC-1 lists open Sessions as tabs and marks the main view Session selected', () => {
    const { view, actions } = bar({
      state: tabs(['a', 'b']),
      sessions: [summary('a', { retainedBy: { mainView: 1 } }), summary('b', { blank: true })],
    })
    const list = view.getByRole('tablist', { name: 'Open sessions' })
    const [first, second] = within(list).getAllByRole('tab')
    expect(first!.getAttribute('aria-selected')).toBe('true')
    expect(first!.textContent).toContain('Title a')
    expect(first!.querySelector('[data-initial]')?.getAttribute('data-initial')).toBe('D')
    expect(first!.textContent).not.toContain('D')
    expect(second!.textContent).toContain('New session')
    fireEvent.click(second!)
    expect(actions.activate).toHaveBeenCalledWith('b')
  })

  it('AC-4 shows running, waiting and unseen completion as glyphs with text labels', () => {
    const { view } = bar({
      state: tabs(['run', 'wait', 'done', 'here']),
      sessions: ['run', 'wait', 'done'].map(id => summary(id)).concat(summary('here', { retainedBy: { mainView: 1 } })),
      statuses: [
        ['run', { running: true }],
        ['wait', { pendingInteraction: { key: 'k', kind: 'approval', sessionId: sid('wait') } as never }],
        ['done', { completionUnread: true }],
        ['here', { completionUnread: true }],
      ],
    })
    const status = (id: string) => view.container.querySelector(`[data-tab-id="${id}"]`)!.getAttribute('data-tab-status')
    expect(status('run')).toBe('running')
    expect(status('wait')).toBe('waiting')
    expect(status('done')).toBe('unread')
    expect(status('here')).toBe('idle')
    expect(view.getAllByRole('tab')[2]!.textContent).toContain('Finished, not viewed')
    expect(view.container.querySelector('[data-tab-id="run"] [data-state="ongoing"]')).not.toBeNull()
  })

  it('AC-2 closes with the close button and the middle button, and starts a Session with +', () => {
    const { view, actions } = bar({ state: tabs(['a']), sessions: [summary('a')] })
    fireEvent.click(view.getByRole('button', { name: 'Close tab: Title a' }))
    expect(actions.close).toHaveBeenCalledWith('a')
    fireEvent(view.container.querySelector('[data-tab-id="a"]')!, new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    expect(actions.close).toHaveBeenCalledTimes(2)
    fireEvent.click(view.getByRole('button', { name: 'New session' }))
    expect(actions.startSession).toHaveBeenCalledOnce()
  })

  it('AC-10 walks tabs with the arrow keys and closes with Delete', () => {
    const { view, actions } = bar({ state: tabs(['a', 'b']), sessions: [summary('a'), summary('b')] })
    const [first, second] = view.getAllByRole('tab')
    first!.focus()
    fireEvent.keyDown(first!, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(second)
    fireEvent.keyDown(second!, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first!, { key: 'Delete' })
    expect(actions.close).toHaveBeenCalledWith('a')
  })

  it('AC-10 walks to the ends with Home and End, ignores other keys and other mouse buttons, and skips unknown tabs', () => {
    const { view, actions } = bar({
      state: tabs(['a', 'gone', 'b', 'c']),
      sessions: [summary('a'), summary('b', { running: true }), summary('c')],
      statuses: [['b', {}]],
      untitled: true,
    })
    const [first, second, third] = view.getAllByRole('tab')
    expect(view.getAllByRole('tab')).toHaveLength(3)
    expect(view.container.querySelector('[data-tab-id="b"]')!.getAttribute('data-tab-status')).toBe('running')
    // An untitled Workspace names the tab by its path.
    expect(first!.getAttribute('title')).toContain('/w/dotfiles')
    first!.focus()
    fireEvent.keyDown(first!, { key: 'End' })
    expect(document.activeElement).toBe(third)
    fireEvent.keyDown(third!, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(second)
    fireEvent.keyDown(second!, { key: 'Home' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first!, { key: 'x' })
    expect(document.activeElement).toBe(first)
    fireEvent(view.container.querySelector('[data-tab-id="a"]')!, new MouseEvent('auxclick', { bubbles: true, button: 0 }))
    expect(actions.close).not.toHaveBeenCalled()
  })

  it('AC-5 reorders a dragged tab where it drops and ignores drags from elsewhere', () => {
    const { view, actions } = bar({ state: tabs(['a', 'b']), sessions: [summary('a'), summary('b')] })
    const tabA = view.container.querySelector<HTMLElement>('[data-tab-id="a"]')!
    const tabB = view.container.querySelector<HTMLElement>('[data-tab-id="b"]')!
    expect(fireEvent.dragOver(tabA, { dataTransfer: tabDrag() })).toBe(true)
    fireEvent.dragStart(tabB, { dataTransfer: tabDrag() })
    expect(tabB.className).toMatch(/dragging/)
    expect(fireEvent.dragOver(tabA, { dataTransfer: tabDrag() })).toBe(false)
    fireEvent.drop(tabA, { dataTransfer: tabDrag() })
    expect(actions.move).toHaveBeenCalledWith('b', 0)
    fireEvent.drop(tabA, { dataTransfer: tabDrag() })
    expect(actions.move).toHaveBeenCalledOnce()
    fireEvent.dragStart(tabB, { dataTransfer: tabDrag() })
    fireEvent.dragEnd(tabB)
    expect(tabB.className).not.toMatch(/dragging/)
  })

  it('AC-6 runs every tab context menu action and closes the menus with Escape', async () => {
    const { view, actions } = bar({ state: tabs(['a', 'b', 'c'], ['a']), sessions: [summary('a'), summary('b'), summary('c')] })
    const open = (id: string) => { fireEvent.contextMenu(view.container.querySelector(`[data-tab-id="${id}"]`)!) }
    const pick = (name: string) => { fireEvent.click(screen.getByRole('menuitem', { name })) }
    open('a')
    pick(en['tabs.unpin'])
    expect(actions.setPinned).toHaveBeenCalledWith('a', false)
    open('b')
    pick(en['tabs.pin'])
    expect(actions.setPinned).toHaveBeenCalledWith('b', true)
    open('b')
    pick(en['tabs.close'])
    expect(actions.close).toHaveBeenCalledWith('b')
    open('b')
    pick(en['tabs.closeOthers'])
    expect(actions.closeMany).toHaveBeenCalledWith('b', 'others')
    open('b')
    pick(en['tabs.closeRight'])
    expect(actions.closeMany).toHaveBeenCalledWith('b', 'right')
    open('c')
    pick(en['tabs.copyId'])
    expect(actions.copyId).toHaveBeenCalledWith('c')
    open('c')
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    expect(screen.queryByRole('menuitem', { name: en['tabs.copyId'] })).toBeNull()
    fireEvent.click(view.getByRole('button', { name: en['tabs.switch'] }))
    expect(await screen.findAllByRole('menuitem')).toHaveLength(3)
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    expect(screen.queryByRole('menuitem')).toBeNull()
  })

  it('hides the close button on pinned tabs', () => {
    const { view } = bar({ state: tabs(['a'], ['a']), sessions: [summary('a')] })
    expect(view.queryByRole('button', { name: /Close tab/ })).toBeNull()
    expect(view.getByRole('tab').textContent).toContain('Pinned')
  })

  it('AC-11 offers one switcher for narrow columns that names the position and lists every tab', async () => {
    const { view, actions } = bar({
      state: tabs(['a', 'b', 'c']),
      sessions: [summary('a'), summary('b', { retainedBy: { mainView: 1 } }), summary('c')],
      statuses: [['c', { pendingInteraction: {} as never }]],
    })
    const switcher = view.getByRole('button', { name: 'Switch tab' })
    expect(switcher.textContent).toContain('[2/3]')
    expect(switcher.textContent).toContain('Title b')
    fireEvent.click(switcher)
    const items = await screen.findAllByRole('menuitem')
    expect(items.map(item => item.textContent)).toEqual(['Title a', 'Title b, current', 'Title c!, Waiting for you'])
    fireEvent.click(items[2]!)
    expect(actions.activate).toHaveBeenCalledWith('c')
  })
})
