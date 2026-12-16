// @vitest-environment jsdom
/**
 * Sessions side by side (specs/client/0011, specs/client/0014): multi-pane
 * split navigation, persistence, the panes, the drop zones, and the menus.
 */
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@squidharness/cordis'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import { bindSnapshotSelector, makeTranslate } from '@squidharness/squid-client-test-runtime'
import type {
  ISessions, SessionListState, SessionReference, SessionSnapshot, SessionSummary, SessionTarget,
} from '@squidharness/squid-api-session-controller/client'
import type { IWorkspaces, WorkspaceId, WorkspaceSnapshot } from '@squidharness/squid-api-workspace-controller/client'
import type { ClientRemote } from '@squidharness/squid-api-remotes/client'
import { LayoutController, type MainSplitInfo } from '@squidharness/squid-client-ui-layout/client'
import type { ConversationSnapshot } from '@squidharness/squid-client-ui-conversation/client'
import type { SessionStatus } from '@squidharness/squid-client-ui-session/client'
import { LocaleRuntime } from '@squidharness/squid-client-locale/client'
import type { SessionId } from '@squidharness/squid-session/types'
import { createLayoutStore } from '../../ui-layout/src/client/stores.ts'
import type { RowToast, SessionMenuItemProps, SessionTabBarProps } from '../src/client/contract/slots.ts'
import {
  LEGACY_SPLIT_STORAGE_KEY, NO_SPLIT_VIEW, SPLIT_STORAGE_KEY, UiWorkspaceService, type SessionSplitView,
} from '../src/client/navigation.ts'
import {
  SplitConversation, SplitConversationView, SplitSessionSeat, type SplitConversationProps, type SplitSessionSeatProps,
} from '../src/client/split/SplitSessionSeat.tsx'
import { carriesSession, SplitDropOverlay, type SplitDropOverlayProps } from '../src/client/split/SplitDropOverlay.tsx'
import { OpenToSideMenuItem, type OpenToSideInjected } from '../src/client/split/OpenToSideMenuItem.tsx'
import {
  equalSizes, NO_SAVED_SPLIT, paneShares, parseSavedSplit, resizePanes, SESSION_DRAG_TYPE,
} from '../src/client/split/model.ts'
import { SessionTabBar } from '../src/client/tabs/SessionTabBar.tsx'
import { createWorkspaceViewStore } from '../src/client/stores.ts'
import { en, zh } from '../src/client/locales.ts'

const LIMITS = { maxPanes: 4, minRatio: 0.2 }

const sid = (id: string) => id as SessionId
const ref = (id: string) => ({ sessionId: sid(id) }) as SessionReference
const summary = (id: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id: sid(id), displayTitle: `title ${id}`, running: false, blank: false, updatedAt: 1, retainedBy: {}, ...extra,
})
const sessionList = (items: readonly SessionSummary[]): SessionListState => ({
  ids: items.map(item => item.id),
  byId: Object.fromEntries(items.map(item => [item.id, item])),
  phase: 'ready',
  projectionsBySession: {},
})
const workspaceList = (sessionIds: readonly string[], archived: readonly string[] = []): WorkspaceSnapshot => ({
  items: [{
    workspaceId: 'w' as WorkspaceId, path: '/projects/w', title: 'w', sessionIds: sessionIds.map(sid),
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  }],
  archivedSessionIds: archived.map(sid), pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
})
const ids = (split: SessionSplitView) => split.references.map(reference => reference.sessionId)

const contexts: Context[] = []

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('innerWidth', 1400)
})
afterEach(async () => {
  cleanup()
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The real layout store and controller, with a service over scripted Session and Workspace lists. */
async function bench(options: { tabs?: readonly string[]; current?: string; width?: number } = {}) {
  const all = ['a', 'b', 'c', 'd', 'e']
  localStorage.setItem('squid.sessions.tabs.v1', JSON.stringify({ ids: options.tabs ?? ['a', 'b'], pinned: [], closed: [] }))
  localStorage.setItem('squid.sessions.current', JSON.stringify({ sessionId: options.current ?? 'a' }))
  if (options.width !== undefined) vi.stubGlobal('innerWidth', options.width)
  const ctx = new Context()
  contexts.push(ctx)
  const locale = new LocaleRuntime(ctx)
  locale.setLocale('en')
  ctx.effect(() => locale.register('workspace', { en, zh }))
  ctx.provide('locale', locale)
  const layoutStore = createLayoutStore().create()
  const mainSplit = {
    getSnapshot: (): MainSplitInfo => layoutStore.getSnapshot().mainSplit,
    subscribe: (listener: () => void) => layoutStore.subscribe(listener),
  }
  const layout = new LayoutController(layoutStore.actions, () => true, {
    getSnapshot: () => layoutStore.getSnapshot().panelInfo,
    subscribe: listener => layoutStore.subscribe(listener),
  }, mainSplit)
  ctx.provide('layout', layout)
  const sessionsList = createSnapshotStore(sessionList(all.map(id => summary(id))))
  const counts = new Map<string, Record<string, number>>()
  const retain = vi.fn((target: SessionTarget, options: { source: string }) => {
    const id = typeof target === 'string' ? target : target.childSessionId
    const bySource = counts.get(id) ?? {}
    bySource[options.source] = (bySource[options.source] ?? 0) + 1
    counts.set(id, bySource)
    let released = false
    const release = () => {
      if (released) return
      released = true
      bySource[options.source] = (bySource[options.source] ?? 0) - 1
    }
    const binding = { sessionId: id } as SessionReference['binding']
    const reference: SessionReference = {
      sessionId: sid(id), binding, ready: Promise.resolve(binding), release, [Symbol.dispose]: release,
    }
    return reference
  })
  const sessions: Pick<ISessions, 'list' | 'retain' | 'subagentAddress' | 'binding' | 'create' | 'delete'> = {
    list: sessionsList,
    retain,
    subagentAddress: () => undefined,
    binding: () => undefined,
    create: vi.fn(async () => sid('created')),
    delete: vi.fn(async () => {}),
  }
  const workspacesList = createSnapshotStore(workspaceList(all))
  const workspaces: Pick<IWorkspaces, 'list' | 'archiveSession' | 'initializeDefault'> = {
    list: workspacesList,
    archiveSession: vi.fn(async (sessionId: SessionId) => {
      workspacesList.set(workspaceList(all, [...workspacesList.getSnapshot().archivedSessionIds, sessionId]))
    }),
    initializeDefault: vi.fn(async () => undefined),
  }
  const directoryPicker: Pick<ClientRemote['directoryPicker'], 'pick'> = { pick: vi.fn() }
  const service = new UiWorkspaceService(
    ctx,
    directoryPicker as ClientRemote['directoryPicker'],
    workspaces as IWorkspaces,
    sessions as ISessions,
    createWorkspaceViewStore().create().actions,
    vi.fn<(toast: RowToast) => void>(),
  )
  /** Live retains per source; a Session shown on screen is retained once. */
  const retained = (id: string) => Object.fromEntries(Object.entries(counts.get(id) ?? {}).filter(([, count]) => count > 0))
  const saved = (): unknown => JSON.parse(localStorage.getItem(SPLIT_STORAGE_KEY) ?? 'null')
  const panes = () => ids(service.split.getSnapshot())
  // Startup restoration settles its selection in a microtask.
  await new Promise((resolve) => { setTimeout(resolve, 0) })
  return { ctx, service, layout, layoutStore, retained, saved, panes, sessionsList, workspacesList, workspaces, sessions }
}

describe('split navigation', () => {
  it('AC-1 adds panes up to the frame capacity, each Session retained once, at equal widths', async () => {
    const b = await bench({ tabs: ['a', 'b', 'c', 'd'] })
    expect(b.service.split.getSnapshot()).toEqual(NO_SPLIT_VIEW)
    expect(b.retained('a')).toEqual({ mainView: 1 })
    expect(b.service.canOpenToSide(sid('a'))).toBe(false)
    expect(b.service.canOpenToSide(sid('b'))).toBe(true)
    b.service.openToSide(sid('b'))
    expect(b.retained('a')).toEqual({ mainView: 1 })
    expect(b.retained('b')).toEqual({ splitView: 1 })
    expect(b.service.split.getSnapshot()).toMatchObject({ focused: 1, sizes: [1] })
    expect(b.layout.mainSplit.getSnapshot()).toMatchObject({ shown: true, ratio: 0.5, focused: 'secondary' })
    expect(b.service.canOpenToSide(sid('b'))).toBe(false)
    // A frame change that leaves the split alone writes nothing.
    const before = b.saved()
    b.layoutStore.actions.setViewportWidth(1300)
    expect(b.saved()).toEqual(before)
    b.layoutStore.actions.setViewportWidth(1400)
    // A third pane appends and every pane takes a third.
    b.service.openToSide(sid('c'))
    expect(b.panes()).toEqual(['b', 'c'])
    expect(b.retained('b')).toEqual({ splitView: 1 })
    expect(b.retained('c')).toEqual({ splitView: 1 })
    expect(b.service.split.getSnapshot()).toMatchObject({ focused: 2, sizes: [0.5, 0.5] })
    expect(b.layout.mainSplit.getSnapshot().ratio).toBeCloseTo(1 / 3)
    // A 1400px frame fits three panes; a fourth is not offered.
    expect(b.service.canOpenToSide(sid('d'))).toBe(false)
    b.service.openToSide(sid('d'))
    expect(b.retained('d')).toEqual({})
    // Opening a Session already on screen only focuses it.
    b.service.openToSide(sid('b'))
    expect(b.service.split.getSnapshot().focused).toBe(1)
    b.service.openToSide(sid('a'))
    expect(b.service.split.getSnapshot().focused).toBe(0)
    expect(b.layout.mainSplit.getSnapshot().focused).toBe('primary')
    // A wider frame fits four; a pane opens at a chosen position.
    b.layoutStore.actions.setViewportWidth(1920)
    b.service.openToSide(sid('d'), 1)
    expect(b.panes()).toEqual(['d', 'b', 'c'])
    expect(b.service.split.getSnapshot()).toMatchObject({ focused: 1, sizes: equalSizes(3) })
    expect(b.layout.mainSplit.getSnapshot().ratio).toBe(0.25)
    expect(b.service.tabs.getSnapshot().ids).toEqual(['a', 'b', 'c', 'd'])
    expect(b.service.canOpenToSide(sid('e'))).toBe(false)
    b.service.closeSplit()
    for (const id of ['b', 'c', 'd']) expect(b.retained(id)).toEqual({})
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
    expect(b.service.split.getSnapshot()).toEqual(NO_SPLIT_VIEW)
    b.service.closeSplit()
    // The frame closing the split from elsewhere releases every pane.
    b.service.openToSide(sid('b'))
    b.service.openToSide(sid('c'))
    b.layout.closeMainSplit()
    expect(b.retained('b')).toEqual({})
    expect(b.retained('c')).toEqual({})
    expect(b.panes()).toEqual([])
  })

  it('AC-2 navigation, focus reports and the active pane follow the focused pane', async () => {
    const b = await bench({ tabs: ['a', 'b', 'c', 'd'] })
    b.service.openToSide(sid('b'))
    b.service.openToSide(sid('c'))
    // A tab opened while a side pane has focus lands in that pane.
    b.service.openSession(sid('d'))
    expect(b.panes()).toEqual(['b', 'd'])
    expect(b.retained('c')).toEqual({})
    expect(b.retained('d')).toEqual({ splitView: 1 })
    expect(b.retained('a')).toEqual({ mainView: 1 })
    // The frame reports focus moving to the main pane, then back to the second seat.
    act(() => { b.layoutStore.actions.focusMainSplit('primary') })
    expect(b.service.split.getSnapshot().focused).toBe(0)
    act(() => { b.layoutStore.actions.focusMainSplit('secondary') })
    expect(b.service.split.getSnapshot().focused).toBe(2)
    b.service.focusPane(1)
    act(() => { b.layoutStore.actions.focusMainSplit('primary') })
    act(() => { b.layoutStore.actions.focusMainSplit('secondary') })
    expect(b.service.split.getSnapshot().focused).toBe(1)
    // A Session on screen only takes focus.
    b.service.openSession(sid('d'))
    expect(b.service.split.getSnapshot().focused).toBe(2)
    b.service.openSession(sid('a'))
    expect(b.service.split.getSnapshot().focused).toBe(0)
    expect(b.layout.mainSplit.getSnapshot().focused).toBe('primary')
    expect(b.retained('a')).toEqual({ mainView: 1 })
    // With the main pane focused, another Session replaces the main one.
    b.service.openSession(sid('c'))
    expect(b.retained('c')).toEqual({ mainView: 1 })
    expect(b.retained('a')).toEqual({})
    // A subagent address always opens in the main pane.
    b.service.focusPane(1)
    b.service.openSession({ parentSessionId: sid('c'), childSessionId: sid('a'), mode: 'one-shot' })
    expect(b.retained('a')).toEqual({ mainView: 1 })
    // Unknown panes are ignored.
    b.service.focusPane(7)
    b.service.focusPane(-1)
    b.service.focusPane(0.5)
    expect(b.service.split.getSnapshot().focused).toBe(1)
    b.layoutStore.actions.setMainSplitRatio(0.3)
    expect(b.saved()).toMatchObject({ sessions: ['b', 'd'], focused: 1, ratio: 0.3 })
  })

  it('AC-5 shows a Session in an existing pane, or only focuses one already on screen', async () => {
    const b = await bench({ tabs: ['a', 'b'] })
    b.service.showInPane(sid('c'), 0)
    expect(b.retained('c')).toEqual({ mainView: 1 })
    expect(b.retained('a')).toEqual({})
    b.service.openToSide(sid('b'))
    b.service.setSplitSizes([1])
    b.service.showInPane(sid('d'), 1)
    expect(b.panes()).toEqual(['d'])
    expect(b.retained('b')).toEqual({})
    expect(b.retained('d')).toEqual({ splitView: 1 })
    expect(b.service.tabs.getSnapshot().ids).toContain('d')
    b.service.showInPane(sid('c'), 1)
    expect(b.service.split.getSnapshot().focused).toBe(0)
    expect(b.panes()).toEqual(['d'])
    b.service.showInPane(sid('e'), 2)
    b.service.showInPane(sid('e'), -1)
    b.service.showInPane(sid('e'), 1.5)
    expect(b.retained('e')).toEqual({})
    b.service.showInPane(sid('a'), 0)
    expect(b.retained('a')).toEqual({ mainView: 1 })
    expect(b.panes()).toEqual(['d'])
  })

  it('AC-6 closing a pane removes only it; closing the main pane promotes the first other pane', async () => {
    const b = await bench({ tabs: ['a', 'b', 'c', 'd'], width: 1920 })
    b.service.openToSide(sid('b'))
    b.service.openToSide(sid('c'))
    b.service.openToSide(sid('d'))
    b.service.setSplitSizes([0.5, 0.25, 0.25])
    b.service.setSplitSizes([1])
    expect(b.service.split.getSnapshot().sizes).toEqual([0.5, 0.25, 0.25])
    // Closing the focused pane focuses the one now in its place (the last falls back left).
    b.service.closePane(3)
    expect(b.panes()).toEqual(['b', 'c'])
    expect(b.retained('d')).toEqual({})
    expect(b.service.split.getSnapshot()).toMatchObject({ focused: 2, sizes: [0.5, 0.5] })
    expect(b.service.tabs.getSnapshot().ids).toContain('d')
    b.service.focusPane(1)
    b.service.closePane(2)
    expect(b.service.split.getSnapshot().focused).toBe(1)
    b.service.openToSide(sid('d'))
    b.service.closePane(1)
    expect(b.panes()).toEqual(['d'])
    expect(b.service.split.getSnapshot().focused).toBe(1)
    b.service.openToSide(sid('b'), 1)
    b.service.focusPane(2)
    b.service.closePane(1)
    expect(b.service.split.getSnapshot().focused).toBe(1)
    b.service.closePane(5)
    b.service.closePane(-2)
    expect(b.panes()).toEqual(['d'])
    // The main pane closing promotes the first pane, keeping it retained throughout.
    b.service.openToSide(sid('c'))
    b.service.closePane(0)
    expect(b.retained('d')).toEqual({ mainView: 1 })
    expect(b.retained('a')).toEqual({})
    expect(b.panes()).toEqual(['c'])
    expect(b.service.split.getSnapshot().focused).toBe(0)
    b.service.closePane(1)
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
    b.service.closePane(0)
    b.service.setSplitSizes([])
    expect(b.retained('d')).toEqual({ mainView: 1 })
  })

  it('AC-3 a narrow frame cannot open a split', async () => {
    const b = await bench()
    b.layoutStore.actions.setViewportWidth(900)
    expect(b.service.canOpenToSide(sid('b'))).toBe(false)
    b.service.openToSide(sid('b'))
    expect(b.retained('b')).toEqual({})
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
  })

  it('AC-4 a reload brings back every pane, the focused pane and the widths', async () => {
    localStorage.setItem(SPLIT_STORAGE_KEY, JSON.stringify({ sessions: ['b', 'c'], focused: 2, ratio: 0.4, sizes: [0.25, 0.75] }))
    const b = await bench()
    expect(b.retained('b')).toEqual({ splitView: 1 })
    expect(b.retained('c')).toEqual({ splitView: 1 })
    expect(b.layout.mainSplit.getSnapshot()).toMatchObject({ shown: true, ratio: 0.4, focused: 'secondary' })
    expect(b.service.split.getSnapshot()).toMatchObject({ focused: 2, sizes: [0.25, 0.75] })
    expect(b.panes()).toEqual(['b', 'c'])
    expect(b.service.tabs.getSnapshot().ids).toEqual(['a', 'b', 'c'])
  })

  it('AC-4 reads the two-pane record once and removes it', async () => {
    localStorage.setItem(LEGACY_SPLIT_STORAGE_KEY, JSON.stringify({ secondary: 'b', focused: 'secondary', ratio: 0.35 }))
    const b = await bench()
    expect(b.retained('b')).toEqual({ splitView: 1 })
    expect(b.layout.mainSplit.getSnapshot()).toMatchObject({ shown: true, ratio: 0.35, focused: 'secondary' })
    expect(localStorage.getItem(LEGACY_SPLIT_STORAGE_KEY)).toBeNull()
    expect(b.saved()).toEqual({ sessions: ['b'], focused: 1, ratio: 0.35, sizes: [1] })
    cleanup()
    // A current record wins over a leftover predecessor.
    localStorage.setItem(LEGACY_SPLIT_STORAGE_KEY, JSON.stringify({ secondary: 'c', focused: 'primary', ratio: 0.5 }))
    const again = await bench()
    expect(again.panes()).toEqual(['b'])
    expect(localStorage.getItem(LEGACY_SPLIT_STORAGE_KEY)).not.toBeNull()
  })

  it('AC-4 a corrupt two-pane record reads as one column', async () => {
    localStorage.setItem(LEGACY_SPLIT_STORAGE_KEY, '{not json')
    const b = await bench()
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
    expect(localStorage.getItem(LEGACY_SPLIT_STORAGE_KEY)).toBeNull()
  })

  it('AC-4 drops saved panes whose Session is gone or is the main one', async () => {
    localStorage.setItem(SPLIT_STORAGE_KEY, JSON.stringify({ sessions: ['gone'], focused: 1, ratio: 0.35, sizes: [1] }))
    const gone = await bench()
    expect(gone.layout.mainSplit.getSnapshot().shown).toBe(false)
    expect(gone.saved()).toEqual({ ...NO_SAVED_SPLIT, ratio: 0.35 })
    localStorage.setItem(SPLIT_STORAGE_KEY, JSON.stringify({ sessions: ['a'], focused: 0, ratio: 0.5, sizes: [1] }))
    const same = await bench()
    expect(same.retained('a')).toEqual({ mainView: 1 })
    expect(same.layout.mainSplit.getSnapshot().shown).toBe(false)
    // One missing pane leaves the rest at equal widths, focused on the main pane.
    localStorage.setItem(SPLIT_STORAGE_KEY, JSON.stringify({ sessions: ['b', 'gone', 'c'], focused: 3, ratio: 0.2, sizes: [0.2, 0.2, 0.6] }))
    const partial = await bench()
    expect(partial.panes()).toEqual(['b', 'c'])
    expect(partial.service.split.getSnapshot()).toMatchObject({ focused: 0, sizes: [0.5, 0.5] })
    expect(partial.layout.mainSplit.getSnapshot().ratio).toBeCloseTo(1 / 3)
  })

  it('closing a tab closes only its pane; closing the main tab promotes the first pane', async () => {
    const b = await bench({ tabs: ['a', 'b', 'c', 'd', 'e'] })
    b.service.openToSide(sid('b'))
    b.service.openToSide(sid('c'))
    b.service.closeTab(sid('b'))
    expect(b.panes()).toEqual(['c'])
    expect(b.retained('a')).toEqual({ mainView: 1 })
    expect(b.service.tabs.getSnapshot().ids).toEqual(['a', 'c', 'd', 'e'])
    b.service.closeTab(sid('a'))
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
    expect(b.retained('c')).toEqual({ mainView: 1 })
    expect(b.retained('a')).toEqual({})
    // A tab off screen closes without touching the panes.
    b.service.openToSide(sid('d'))
    b.service.closeTab(sid('e'))
    expect(b.panes()).toEqual(['d'])
    expect(b.retained('c')).toEqual({ mainView: 1 })
  })

  it('closing other tabs closes their panes and moves the kept tab into the main pane', async () => {
    const b = await bench({ tabs: ['a', 'b', 'c', 'd'] })
    b.service.openToSide(sid('b'))
    b.service.openToSide(sid('c'))
    b.service.closeTabs(sid('c'), 'others')
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
    expect(b.retained('c')).toEqual({ mainView: 1 })
    expect(b.retained('a')).toEqual({})
    expect(b.retained('b')).toEqual({})
    // Closing to the right keeps the main pane and the panes left of the kept tab.
    const right = await bench({ tabs: ['a', 'b', 'c', 'd'] })
    right.service.openToSide(sid('b'))
    right.service.openToSide(sid('d'))
    right.service.closeTabs(sid('c'), 'right')
    expect(right.panes()).toEqual(['b'])
    expect(right.retained('a')).toEqual({ mainView: 1 })
  })

  it('without a split, closing tabs keeps the old one-column rules', async () => {
    const b = await bench({ tabs: ['a', 'b', 'c'] })
    b.service.moveTab(sid('c'), 0)
    expect(b.service.tabs.getSnapshot().ids).toEqual(['c', 'a', 'b'])
    b.service.closeTabs(sid('b'), 'others')
    expect(b.retained('b')).toEqual({ mainView: 1 })
    expect(b.service.tabs.getSnapshot().ids).toEqual(['b'])
    b.service.closeTab(sid('b'))
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(b.sessions.create).toHaveBeenCalled()
  })

  it('archiving a pane closes it; archiving the main Session promotes the first pane', async () => {
    const b = await bench({ tabs: ['a', 'b', 'c', 'd'] })
    b.service.openToSide(sid('b'))
    b.service.openToSide(sid('c'))
    await b.service.archiveSession(sid('b'))
    expect(b.panes()).toEqual(['c'])
    expect(b.retained('b')).toEqual({})
    await b.service.archiveSession(sid('a'))
    expect(b.retained('c')).toEqual({ mainView: 1 })
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
    // Archived elsewhere: the list update closes the pane and keeps its tab out.
    b.service.openToSide(sid('d'))
    act(() => { b.workspacesList.set(workspaceList(['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'd'])) })
    expect(b.panes()).toEqual([])
    expect(b.service.tabs.getSnapshot().ids).not.toContain('d')
  })

  it('keeps every visible Session tab when the lists prune closed Sessions', async () => {
    const b = await bench({ tabs: ['a', 'b', 'c'] })
    b.service.openToSide(sid('b'))
    act(() => { b.sessionsList.set(sessionList([summary('a'), summary('c')])) })
    expect(b.service.tabs.getSnapshot().ids).toEqual(['a', 'b', 'c'])
  })

  it('reopens nothing without a closed tab, and any closed tab while the lists load', async () => {
    const b = await bench({ tabs: ['a', 'b'] })
    b.service.reopenClosedTab()
    expect(b.retained('a')).toEqual({ mainView: 1 })
    b.service.closeTab(sid('b'))
    act(() => { b.sessionsList.set({ ...b.sessionsList.getSnapshot(), phase: 'pending' }) })
    b.service.reopenClosedTab()
    expect(b.retained('b')).toEqual({ mainView: 1 })
  })

  it('releases every pane when the service is disposed', async () => {
    const b = await bench()
    b.service.openToSide(sid('b'))
    b.service.openToSide(sid('c'))
    await b.ctx.fiber.dispose()
    expect(b.retained('b')).toEqual({})
    expect(b.retained('c')).toEqual({})
  })
})

describe('split model', () => {
  it('derives pane shares and moves dividers, keeping every pane at the split minimum', () => {
    expect(equalSizes(3)).toEqual([1 / 3, 1 / 3, 1 / 3])
    expect(paneShares(0.5, [0.5, 0.5])).toEqual([0.5, 0.25, 0.25])
    expect(resizePanes(0.5, [1], 0, 0.05, 0.2)).toEqual({ ratio: 0.55, sizes: [1] })
    const moved = paneShares(...Object.values(resizePanes(0.25, equalSizes(3), 1, 0.1, 0.2)) as [number, number[]])
    expect(Math.min(...moved)).toBeCloseTo(0.2)
    expect(moved.reduce((sum, share) => sum + share, 0)).toBeCloseTo(1)
    expect(moved[1]).toBeGreaterThan(moved[0]!)
    const clamped = resizePanes(0.5, [1], 0, -1, 0.2)
    expect(clamped.ratio).toBeCloseTo(0.2)
  })

  it('parses the current and the two-pane stored split, dropping what does not fit', () => {
    expect(parseSavedSplit(null, LIMITS)).toEqual(NO_SAVED_SPLIT)
    expect(parseSavedSplit('x', LIMITS)).toEqual(NO_SAVED_SPLIT)
    expect(parseSavedSplit({ secondary: 'b', focused: 'secondary', ratio: 0.3 }, LIMITS))
      .toEqual({ sessions: ['b'], focused: 1, ratio: 0.3, sizes: [1] })
    expect(parseSavedSplit({ focused: 'primary', ratio: Number.NaN }, LIMITS))
      .toEqual({ sessions: [], focused: 0, ratio: 0.5, sizes: [] })
    expect(parseSavedSplit({ sessions: ['b', 'b', 7, '', 'c', 'd', 'e'], focused: 2, ratio: 0.25, sizes: [2, 1, 1] }, LIMITS))
      .toEqual({ sessions: ['b', 'c', 'd'], focused: 2, ratio: 0.25, sizes: [0.5, 0.25, 0.25] })
    expect(parseSavedSplit({ sessions: ['b'], focused: 4, sizes: [0] }, LIMITS))
      .toEqual({ sessions: ['b'], focused: 0, ratio: 0.5, sizes: [1] })
    expect(parseSavedSplit({ sessions: 'b', focused: 1.5, sizes: 'x' }, LIMITS))
      .toEqual({ sessions: [], focused: 0, ratio: 0.5, sizes: [] })
    expect(parseSavedSplit({ sessions: ['b', 'c'], focused: 1, sizes: [1] }, LIMITS).sizes).toEqual([0.5, 0.5])
  })
})

describe('split panes', () => {
  const t = makeTranslate(en)

  function seat(initial: SessionSplitView = { references: [ref('b')], focused: 1, sizes: [1] },
    overrides: Partial<SplitSessionSeatProps> = {}, wrapped = true) {
    const split = createSnapshotStore<SessionSplitView>(initial)
    const list = createSnapshotStore(sessionList([summary('b'), summary('c'), summary('n', { blank: true })]))
    const setRatio = vi.fn()
    const closePane = vi.fn()
    const focusPane = vi.fn()
    const setSplitSizes = vi.fn<(sizes: readonly number[]) => void>()
    const renderSlot = vi.fn(() => <textarea data-testid="split-conversation" />)
    const SessionProvider = ({ children, session }: { children: ReactNode; session?: SessionReference | undefined }) => (
      <div data-testid="provider" data-session={session?.sessionId}>{children}</div>
    )
    const props = {
      ratio: 0.5, solo: false, setRatio, useSplit: bindSnapshotSelector(split), useSessions: bindSnapshotSelector(list),
      closePane, focusPane, setSplitSizes, minRatio: 0.2, renderSlot, SessionProvider, t, ...overrides,
    }
    const element = <SplitSessionSeat {...props as SplitSessionSeatProps} />
    const view = render(wrapped ? <div data-main-split="split">{element}</div> : element)
    return { split, setRatio, closePane, focusPane, setSplitSizes, renderSlot, view }
  }

  it('AC-1 binds each pane explicitly, titles it, and closes it from its header', async () => {
    const s = seat({ references: [ref('b'), ref('n'), ref('unknown')], focused: 2, sizes: [0.2, 0.3, 0.5] })
    expect(screen.getAllByTestId('provider').map(node => node.getAttribute('data-session'))).toEqual(['b', 'n', 'unknown'])
    const panes = screen.getAllByRole('region')
    expect(panes.map(pane => pane.getAttribute('aria-label'))).toEqual(['Pane 2', 'Pane 3', 'Pane 4'])
    expect(panes[0]!.textContent).toContain('title b')
    expect(panes[1]!.textContent).toContain(en['tabs.new'])
    expect(panes[2]!.textContent).toContain('unknown')
    expect(panes.map(pane => pane.style.flexGrow)).toEqual(['0.2', '0.3', '0.5'])
    // The focused pane carries the focus rule and holds keyboard focus.
    expect(panes[1]!.hasAttribute('data-focused')).toBe(true)
    expect(panes[0]!.hasAttribute('data-focused')).toBe(false)
    expect(panes[1]!.contains(document.activeElement)).toBe(true)
    fireEvent.click(within(panes[2]!).getByRole('button', { name: en['split.close'] }))
    expect(s.closePane).toHaveBeenCalledWith(3)
    fireEvent.pointerDown(panes[0]!)
    expect(s.focusPane).toHaveBeenCalledWith(1)
    expect(screen.getAllByRole('separator')).toHaveLength(3)
    act(() => { s.split.set(NO_SPLIT_VIEW) })
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('AC-2 moves keyboard focus into a pane focused from elsewhere, composer first', () => {
    const s = seat({ references: [ref('b'), ref('c')], focused: 0, sizes: [0.5, 0.5] })
    const [first, second] = screen.getAllByRole('region')
    expect(first!.contains(document.activeElement)).toBe(false)
    act(() => { s.split.set({ references: [ref('b'), ref('c')], focused: 2, sizes: [0.5, 0.5] }) })
    expect(document.activeElement).toBe(within(second!).getByTestId('split-conversation'))
    // A pane already holding focus keeps it where it is.
    const close = within(second!).getByRole('button', { name: en['split.close'] })
    close.focus()
    act(() => { s.split.set({ references: [ref('b'), ref('c')], focused: 2, sizes: [0.4, 0.6] }) })
    expect(document.activeElement).toBe(close)
    // A pane without a composer takes focus itself.
    s.renderSlot.mockImplementation(() => <span />)
    act(() => { s.split.set({ references: [ref('b'), ref('n')], focused: 2, sizes: [0.5, 0.5] }) })
    expect(document.activeElement).toBe(screen.getAllByRole('region')[1])
    // A focused pane that is not rendered is skipped.
    act(() => { s.split.set({ references: [ref('b'), ref('n')], focused: 3, sizes: [0.5, 0.5] }) })
    act(() => { s.split.set({ references: [], focused: 1, sizes: [] }) })
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('AC-1 resizes through every divider by pointer and keyboard, keeping the split minimum', async () => {
    const s = seat({ references: [ref('b'), ref('c')], focused: 1, sizes: [0.5, 0.5] })
    const [first, second] = screen.getAllByRole('separator', { name: en['split.divider'] })
    expect(first!.getAttribute('aria-valuenow')).toBe('50')
    expect(second!.getAttribute('aria-valuenow')).toBe('75')
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 600))
    Element.prototype.setPointerCapture = vi.fn()
    fireEvent.pointerDown(first!, { pointerId: 1, clientX: 500, button: 0 })
    expect(first!.hasAttribute('data-dragging')).toBe(true)
    fireEvent.pointerDown(first!, { pointerId: 2, clientX: 500, button: 0 })
    fireEvent.pointerMove(first!, { pointerId: 2, clientX: 900 })
    fireEvent.pointerMove(first!, { pointerId: 1, clientX: 540 })
    expect(s.setRatio.mock.calls.at(-1)?.[0]).toBeCloseTo(0.54)
    expect(s.setSplitSizes.mock.calls.at(-1)?.[0][0]).toBeCloseTo(0.21 / 0.46)
    fireEvent.pointerUp(first!, { pointerId: 2 })
    fireEvent.pointerUp(first!, { pointerId: 1 })
    expect(first!.hasAttribute('data-dragging')).toBe(false)
    fireEvent.pointerDown(first!, { pointerId: 3, clientX: 500, button: 2 })
    expect(first!.hasAttribute('data-dragging')).toBe(false)
    fireEvent.keyDown(second!, { key: 'ArrowRight' })
    expect(s.setRatio.mock.calls.at(-1)?.[0]).toBeCloseTo(0.5)
    expect(s.setSplitSizes.mock.calls.at(-1)?.[0][0]).toBeCloseTo(0.6)
    fireEvent.keyDown(first!, { key: 'ArrowRight' })
    expect(s.setRatio.mock.calls.at(-1)?.[0]).toBeCloseTo(0.55)
    fireEvent.keyDown(first!, { key: 'ArrowLeft' })
    expect(s.setRatio.mock.calls.at(-1)?.[0]).toBeCloseTo(0.45)
    fireEvent.keyDown(first!, { key: 'Home' })
    expect(s.setRatio.mock.calls.at(-1)?.[0]).toBeCloseTo(0.2)
    fireEvent.keyDown(first!, { key: 'End' })
    expect(s.setRatio.mock.calls.at(-1)?.[0]).toBeCloseTo(0.6)
    const calls = s.setRatio.mock.calls.length
    fireEvent.keyDown(first!, { key: 'Enter' })
    expect(s.setRatio).toHaveBeenCalledTimes(calls)
  })

  it('AC-3 a solo seat on a narrow frame shows only the focused pane, without dividers or a rule', async () => {
    seat({ references: [ref('b'), ref('c')], focused: 2, sizes: [0.5, 0.5] }, { solo: true })
    expect(screen.queryByRole('separator')).toBeNull()
    const panes = screen.getAllByRole('region')
    expect(panes).toHaveLength(1)
    expect(panes[0]!.textContent).toContain('title c')
    expect(panes[0]!.hasAttribute('data-focused')).toBe(false)
    expect(panes[0]!.style.flexGrow).toBe('')
    cleanup()
    const s = seat()
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 0))
    fireEvent.pointerDown(screen.getByRole('separator'), { pointerId: 1, clientX: 10, button: 0 })
    expect(screen.getByRole('separator').hasAttribute('data-dragging')).toBe(false)
    expect(s.setRatio).not.toHaveBeenCalled()
    cleanup()
    seat(undefined, {}, false)
    fireEvent.pointerDown(screen.getByRole('separator'), { pointerId: 1, clientX: 10, button: 0 })
    expect(screen.getByRole('separator').hasAttribute('data-dragging')).toBe(false)
  })

  it('renders the shared Conversation content with the main phase rules', () => {
    const session = createSnapshotStore({
      blank: false, awaitingFirstTurn: false, running: false, promptAttempted: false, openState: 'open', subagent: null,
    } as Partial<SessionSnapshot> as SessionSnapshot)
    const conversation = createSnapshotStore({ activeTargets: new Map() } as Partial<ConversationSnapshot> as ConversationSnapshot)
    const list = createSnapshotStore(sessionList([summary('b')]))
    const renderFactorySlot = vi.fn(() => null)
    const props = {
      sessionId: sid('b'), useSession: bindSnapshotSelector(session), useConversation: bindSnapshotSelector(conversation),
      useSessions: bindSnapshotSelector(list), renderFactorySlot,
    }
    render(<SplitConversation {...props as Partial<SplitConversationProps> as SplitConversationProps} />)
    expect(renderFactorySlot).toHaveBeenLastCalledWith('conversation.content', { variant: 'main', phase: 'active', hero: false },
      { slots: { views: SplitConversationView } })
    act(() => { session.set({ ...session.getSnapshot(), blank: true, awaitingFirstTurn: true, openState: 'loading' }) })
    expect(renderFactorySlot).toHaveBeenLastCalledWith('conversation.content', { variant: 'main', phase: 'settling', hero: false },
      expect.anything())
    act(() => { session.set({ ...session.getSnapshot(), openState: 'open' }) })
    expect(renderFactorySlot).toHaveBeenLastCalledWith('conversation.content', { variant: 'main', phase: 'hero', hero: true },
      expect.anything())
    act(() => { session.set({ ...session.getSnapshot(), promptAttempted: true }) })
    expect(renderFactorySlot).toHaveBeenLastCalledWith('conversation.content', { variant: 'main', phase: 'active', hero: false },
      expect.anything())
    act(() => {
      session.set({
        ...session.getSnapshot(), promptAttempted: false, running: true,
        subagent: { address: { mode: 'continuable', parentSessionId: sid('parent'), childSessionId: sid('a') } },
      })
    })
    expect(renderFactorySlot).toHaveBeenLastCalledWith('conversation.content', { variant: 'main', phase: 'settling', hero: false },
      expect.anything())
    const views = vi.fn(() => null)
    type ViewProps = Parameters<typeof SplitConversationView>[0]
    render(<SplitConversationView {...{ renderSlot: views } as Partial<ViewProps> as ViewProps} />)
    expect(views).toHaveBeenCalledWith('conversation.session', { view: 'chat' })
  })
})

/** A drag data stub carrying the given types and Session id. */
function dragData(types: readonly string[], sessionId = 'c'): DataTransfer {
  const data: Partial<DataTransfer> = {
    types, dropEffect: 'none', effectAllowed: 'move',
    getData: (type: string) => type === SESSION_DRAG_TYPE ? sessionId : '',
  }
  return data as DataTransfer
}

/** Fire a drag event whose dataTransfer jsdom would otherwise drop. */
function fireDrag(target: Element | Document, kind: 'dragEnter' | 'dragOver' | 'dragLeave' | 'drop' | 'dragEnd', data: DataTransfer) {
  const event = createEvent[kind](target)
  Object.defineProperty(event, 'dataTransfer', { value: data })
  act(() => { fireEvent(target, event) })
  return event
}

describe('split drop zones', () => {
  const t = makeTranslate(en)

  /** A main row with the main pane and the given side panes, each 400px wide. */
  function mainRow(sidePanes: number, primaryHidden = false) {
    const row = document.createElement('div')
    row.setAttribute('data-main-row', '')
    const primary = document.createElement('div')
    primary.setAttribute('data-main-side', 'primary')
    primary.hidden = primaryHidden
    primary.getBoundingClientRect = () => new DOMRect(0, 40, 400, 600)
    row.appendChild(primary)
    for (let pane = 1; pane <= sidePanes; pane++) {
      const element = document.createElement('section')
      element.setAttribute('data-split-pane', String(pane))
      element.getBoundingClientRect = () => new DOMRect(pane * 400, 40, 400, 600)
      row.appendChild(element)
    }
    document.body.appendChild(row)
    return row
  }

  function overlay(split: SessionSplitView = NO_SPLIT_VIEW, capacity = 3) {
    const splitStore = createSnapshotStore(split)
    const frame = createSnapshotStore<MainSplitInfo>({ shown: false, ratio: 0.5, focused: 'primary', available: capacity > 1, capacity })
    const list = createSnapshotStore(sessionList([summary('a'), summary('b'), summary('c')]))
    const openToSide = vi.fn()
    const showInPane = vi.fn()
    const props = {
      useSplit: bindSnapshotSelector(splitStore), useFrame: bindSnapshotSelector(frame), useSessions: bindSnapshotSelector(list),
      openToSide, showInPane, t,
    }
    render(<SplitDropOverlay {...props as Partial<SplitDropOverlayProps> as SplitDropOverlayProps} />)
    return { openToSide, showInPane }
  }
  const zones = () => [...document.querySelectorAll<HTMLElement>('[data-split-drop]')]

  afterEach(() => { document.querySelectorAll('[data-main-row]').forEach((row) => { row.remove() }) })

  it('AC-7 tells Session drags from other drags', () => {
    expect(carriesSession({ dataTransfer: null })).toBe(false)
    expect(carriesSession({ dataTransfer: dragData(['text/plain']) })).toBe(false)
    expect(carriesSession({ dataTransfer: dragData([SESSION_DRAG_TYPE]) })).toBe(true)
  })

  it('AC-7 shows a replace zone and an insert strip per pane during a Session drag only', () => {
    mainRow(1)
    const o = overlay({ references: [ref('b')], focused: 1, sizes: [1] })
    expect(zones()).toEqual([])
    fireDrag(document, 'dragEnter', dragData(['text/plain']))
    expect(zones()).toEqual([])
    fireDrag(document, 'dragEnter', dragData([SESSION_DRAG_TYPE]))
    expect(zones().map(zone => zone.getAttribute('data-split-drop'))).toEqual(['replace:0', 'insert:0', 'replace:1', 'insert:1'])
    const [replace0, insert0, , insert1] = zones()
    expect(replace0!.textContent).toBe(en['split.drop.replace'])
    expect(insert0!.textContent).toBe(en['split.drop.insert'])
    expect(replace0!.style.width).toBe('280px')
    expect(insert0!.style.left).toBe('280px')
    expect(insert0!.style.width).toBe('120px')
    // A second dragenter keeps the measurement of the drag start.
    fireDrag(document, 'dragEnter', dragData([SESSION_DRAG_TYPE]))
    expect(zones()).toHaveLength(4)
    // Hovering a zone marks it hot; non-Session drags are not accepted.
    const ignored = fireDrag(insert1!, 'dragOver', dragData(['text/plain']))
    expect(ignored.defaultPrevented).toBe(false)
    const over = fireDrag(insert1!, 'dragOver', dragData([SESSION_DRAG_TYPE]))
    expect(over.defaultPrevented).toBe(true)
    expect(zones()[3]!.hasAttribute('data-hot')).toBe(true)
    fireDrag(zones()[0]!, 'dragLeave', dragData([SESSION_DRAG_TYPE]))
    expect(zones()[3]!.hasAttribute('data-hot')).toBe(true)
    fireDrag(zones()[3]!, 'dragLeave', dragData([SESSION_DRAG_TYPE]))
    expect(zones()[3]!.hasAttribute('data-hot')).toBe(false)
    fireDrag(zones()[3]!, 'dragEnter', dragData([SESSION_DRAG_TYPE]))
    fireDrag(zones()[3]!, 'drop', dragData([SESSION_DRAG_TYPE], 'c'))
    expect(o.openToSide).toHaveBeenCalledWith('c', 2)
    expect(zones()).toEqual([])
    fireDrag(document, 'dragEnter', dragData([SESSION_DRAG_TYPE]))
    fireDrag(zones()[2]!, 'drop', dragData([SESSION_DRAG_TYPE], 'a'))
    expect(o.showInPane).toHaveBeenCalledWith('a', 1)
    // A drag that ends elsewhere hides the zones.
    fireDrag(document, 'dragEnter', dragData([SESSION_DRAG_TYPE]))
    fireDrag(document, 'dragEnd', dragData([SESSION_DRAG_TYPE]))
    expect(zones()).toEqual([])
  })

  it('AC-7 offers only replace zones at capacity and ignores ids this client does not list', () => {
    mainRow(2, true)
    const o = overlay({ references: [ref('b'), ref('c')], focused: 1, sizes: [0.5, 0.5] }, 3)
    fireDrag(document, 'dragEnter', dragData([SESSION_DRAG_TYPE]))
    expect(zones().map(zone => zone.getAttribute('data-split-drop'))).toEqual(['replace:1', 'replace:2'])
    expect(zones()[0]!.style.width).toBe('400px')
    fireDrag(zones()[0]!, 'drop', dragData([SESSION_DRAG_TYPE], 'stranger'))
    fireDrag(document, 'dragEnter', dragData([SESSION_DRAG_TYPE]))
    fireDrag(zones()[0]!, 'drop', dragData([SESSION_DRAG_TYPE], ''))
    expect(o.showInPane).not.toHaveBeenCalled()
    expect(o.openToSide).not.toHaveBeenCalled()
  })

  it('AC-7 measures nothing without a main row', () => {
    overlay()
    fireDrag(document, 'dragEnter', dragData([SESSION_DRAG_TYPE]))
    expect(zones()).toEqual([])
  })
})

describe('row menu and tab menu', () => {
  const t = makeTranslate(en)

  function menuItem(can: boolean, archived = false) {
    const split = createSnapshotStore<SessionSplitView>(NO_SPLIT_VIEW)
    const archivedSet = createSnapshotStore<ReadonlySet<SessionId>>(new Set(archived ? [sid('b')] : []))
    const setMenuOpen = vi.fn()
    const openToSide = vi.fn()
    type Shown = Pick<SessionMenuItemProps<OpenToSideInjected>,
      'sessionId' | 'useMenuOpenState' | 'useSplit' | 'useArchived' | 'canOpenToSide' | 'openToSide' | 't'>
    const props: Shown = {
      sessionId: sid('b'), useMenuOpenState: () => [true, setMenuOpen], useSplit: bindSnapshotSelector(split),
      useArchived: bindSnapshotSelector(archivedSet), canOpenToSide: () => can, openToSide, t,
    }
    render(<OpenToSideMenuItem {...props as SessionMenuItemProps<OpenToSideInjected>} />)
    return { setMenuOpen, openToSide }
  }

  it('AC-8 opens a sidebar Session in a new pane from its row menu', () => {
    const m = menuItem(true)
    fireEvent.click(screen.getByRole('menuitem', { name: en['split.openToSide'] }))
    expect(m.setMenuOpen).toHaveBeenCalledWith(false)
    expect(m.openToSide).toHaveBeenCalledWith('b')
  })

  it('AC-8 disables the row entry when no pane can be added and hides it on archived rows', () => {
    menuItem(false)
    const item = screen.getByRole('menuitem', { name: en['split.openToSide'] })
    expect(item.hasAttribute('disabled') || item.getAttribute('aria-disabled') === 'true').toBe(true)
    cleanup()
    menuItem(true, true)
    expect(screen.queryByRole('menuitem')).toBeNull()
  })

  function tabBar(split: SessionSplitView, canOpen = true) {
    const tabs = createSnapshotStore({ ids: [sid('a'), sid('b'), sid('c')], pinned: [], closed: [] })
    const list = createSnapshotStore(sessionList([summary('a', { retainedBy: { mainView: 1 } }), summary('b'), summary('c')]))
    const statuses = createSnapshotStore<ReadonlyMap<SessionId, SessionStatus>>(new Map())
    const workspaces = createSnapshotStore(workspaceList(['a', 'b', 'c']))
    const panel = createSnapshotStore({ activePanelId: null })
    const splitStore = createSnapshotStore(split)
    const openToSide = vi.fn()
    const canOpenToSide = vi.fn(() => canOpen)
    const props = {
      useTabs: bindSnapshotSelector(tabs), useSplit: bindSnapshotSelector(splitStore), useSessions: bindSnapshotSelector(list),
      useSessionStatus: bindSnapshotSelector(statuses), useWorkspaces: bindSnapshotSelector(workspaces),
      usePanelInfo: bindSnapshotSelector(panel), activate: vi.fn(), close: vi.fn(), closeMany: vi.fn(), move: vi.fn(),
      setPinned: vi.fn(), startSession: vi.fn(), copyId: vi.fn(), canOpenToSide, openToSide, t,
      useDrafts: bindSnapshotSelector(createSnapshotStore({})),
    }
    render(<SessionTabBar {...props as Partial<SessionTabBarProps> as SessionTabBarProps} />)
    return { openToSide, canOpenToSide, splitStore, panel }
  }

  it('AC-8 opens a tab in a new pane from its context menu', async () => {
    const bar = tabBar(NO_SPLIT_VIEW)
    const tab = screen.getAllByRole('tab')[1]!
    fireEvent.contextMenu(tab.parentElement!)
    fireEvent.click(screen.getByRole('menuitem', { name: en['split.openToSide'] }))
    expect(bar.canOpenToSide).toHaveBeenCalledWith('b')
    expect(bar.openToSide).toHaveBeenCalledWith('b')
  })

  it('AC-3 disables Open to the side when no pane can be added', async () => {
    tabBar(NO_SPLIT_VIEW, false)
    fireEvent.contextMenu(screen.getAllByRole('tab')[1]!.parentElement!)
    const item = screen.getByRole('menuitem', { name: en['split.openToSide'] })
    expect(item.hasAttribute('disabled') || item.getAttribute('aria-disabled') === 'true').toBe(true)
  })

  it('AC-7 a dragged tab carries its Session id for the drop zones', () => {
    tabBar(NO_SPLIT_VIEW)
    const setData = vi.fn()
    fireEvent.dragStart(screen.getAllByRole('tab')[2]!.parentElement!, { dataTransfer: { setData, effectAllowed: '' } })
    expect(setData).toHaveBeenCalledWith(SESSION_DRAG_TYPE, 'c')
    expect(setData).toHaveBeenCalledWith('text/plain', 'c')
  })

  it('AC-2 the active tab follows the focused pane and every other visible pane is marked', async () => {
    const bar = tabBar({ references: [ref('b'), ref('c')], focused: 2, sizes: [0.5, 0.5] })
    const strip = screen.getByRole('tablist')
    const [a, b, c] = within(strip).getAllByRole('tab')
    expect(c!.getAttribute('aria-selected')).toBe('true')
    expect(a!.getAttribute('aria-selected')).toBe('false')
    expect(a!.parentElement!.hasAttribute('data-tab-visible')).toBe(true)
    expect(b!.parentElement!.hasAttribute('data-tab-visible')).toBe(true)
    act(() => { bar.splitStore.set({ references: [ref('b'), ref('c')], focused: 0, sizes: [0.5, 0.5] }) })
    expect(a!.getAttribute('aria-selected')).toBe('true')
    expect(c!.parentElement!.hasAttribute('data-tab-visible')).toBe(true)
    act(() => { bar.panel.set({ activePanelId: 'settings' as never }) })
    expect(b!.parentElement!.hasAttribute('data-tab-visible')).toBe(false)
  })
})
