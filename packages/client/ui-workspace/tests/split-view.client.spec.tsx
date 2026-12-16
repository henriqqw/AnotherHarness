// @vitest-environment jsdom
/** Two Sessions side by side (specs/client/0011): split navigation, the seat, and the tab menu. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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
import type { RowToast, SessionTabBarProps } from '../src/client/contract/slots.ts'
import { SPLIT_STORAGE_KEY, UiWorkspaceService, type SessionSplitView } from '../src/client/navigation.ts'
import {
  SplitConversation, SplitConversationView, SplitSessionSeat, type SplitConversationProps, type SplitSessionSeatProps,
} from '../src/client/split/SplitSessionSeat.tsx'
import { SessionTabBar } from '../src/client/tabs/SessionTabBar.tsx'
import { createWorkspaceViewStore } from '../src/client/stores.ts'
import { en, zh } from '../src/client/locales.ts'

const sid = (id: string) => id as SessionId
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
async function bench(options: { tabs?: readonly string[]; current?: string } = {}) {
  const ids = ['a', 'b', 'c']
  localStorage.setItem('squid.sessions.tabs.v1', JSON.stringify({ ids: options.tabs ?? ['a', 'b'], pinned: [], closed: [] }))
  localStorage.setItem('squid.sessions.current', JSON.stringify({ sessionId: options.current ?? 'a' }))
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
  const sessionsList = createSnapshotStore(sessionList(ids.map(id => summary(id))))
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
  const workspacesList = createSnapshotStore(workspaceList(ids))
  const workspaces: Pick<IWorkspaces, 'list' | 'archiveSession' | 'initializeDefault'> = {
    list: workspacesList,
    archiveSession: vi.fn(async (sessionId: SessionId) => {
      workspacesList.set(workspaceList(ids, [...workspacesList.getSnapshot().archivedSessionIds, sessionId]))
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
  // Startup restoration settles its selection in a microtask.
  await new Promise((resolve) => { setTimeout(resolve, 0) })
  return { ctx, service, layout, layoutStore, retained, saved, sessionsList, workspacesList, workspaces, sessions }
}

describe('split navigation', () => {
  it('AC-1 opens a second tab beside the main one, each Session retained once', async () => {
    const b = await bench()
    expect(b.retained('a')).toEqual({ mainView: 1 })
    expect(b.service.canOpenToSide(sid('a'))).toBe(false)
    expect(b.service.canOpenToSide(sid('b'))).toBe(true)
    b.service.openToSide(sid('b'))
    expect(b.retained('a')).toEqual({ mainView: 1 })
    expect(b.retained('b')).toEqual({ splitView: 1 })
    expect(b.service.split.getSnapshot()).toMatchObject({ reference: { sessionId: 'b' }, focused: 'secondary' })
    expect(b.layout.mainSplit.getSnapshot()).toMatchObject({ shown: true, ratio: 0.5, focused: 'secondary' })
    expect(b.service.canOpenToSide(sid('b'))).toBe(false)
    // A frame change that leaves the split alone writes nothing.
    const before = b.saved()
    b.layoutStore.actions.setViewportWidth(1300)
    expect(b.saved()).toEqual(before)
    // Opening another tab to the side replaces the second Session.
    b.service.openToSide(sid('c'))
    expect(b.retained('b')).toEqual({})
    expect(b.retained('c')).toEqual({ splitView: 1 })
    expect(b.service.tabs.getSnapshot().ids).toEqual(['a', 'b', 'c'])
    b.service.openToSide(sid('a'))
    expect(b.retained('a')).toEqual({ mainView: 1 })
    b.service.closeSplit()
    expect(b.retained('c')).toEqual({})
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
    expect(b.service.split.getSnapshot()).toEqual({ reference: undefined, focused: 'primary' })
    b.service.closeSplit()
    // The frame closing the split from elsewhere releases the second Session.
    b.service.openToSide(sid('b'))
    b.layout.closeMainSplit()
    expect(b.retained('b')).toEqual({})
    expect(b.service.split.getSnapshot().reference).toBeUndefined()
  })

  it('AC-2 navigation, focus reports and the active side follow the focused side', async () => {
    const b = await bench({ tabs: ['a', 'b', 'c'] })
    b.service.openToSide(sid('b'))
    // A tab opened while the second side has focus lands there.
    b.service.openSession(sid('c'))
    expect(b.retained('b')).toEqual({})
    expect(b.retained('c')).toEqual({ splitView: 1 })
    expect(b.retained('a')).toEqual({ mainView: 1 })
    // The frame reports focus moving to the main side.
    act(() => { b.layoutStore.actions.focusMainSplit('primary') })
    expect(b.service.split.getSnapshot().focused).toBe('primary')
    b.service.openSession(sid('c'))
    expect(b.layout.mainSplit.getSnapshot().focused).toBe('secondary')
    b.service.openSession(sid('a'))
    expect(b.layout.mainSplit.getSnapshot().focused).toBe('primary')
    expect(b.retained('a')).toEqual({ mainView: 1 })
    b.service.openSession(sid('b'))
    expect(b.retained('b')).toEqual({ mainView: 1 })
    expect(b.retained('a')).toEqual({})
    // A subagent address always opens in the main view.
    act(() => { b.layoutStore.actions.focusMainSplit('secondary') })
    b.service.openSession({ parentSessionId: sid('b'), childSessionId: sid('a'), mode: 'one-shot' })
    expect(b.retained('a')).toEqual({ mainView: 1 })
    b.layoutStore.actions.setMainSplitRatio(0.3)
    expect(b.saved()).toMatchObject({ secondary: 'c', focused: 'secondary', ratio: 0.3 })
  })

  it('AC-3 a narrow frame cannot open a split', async () => {
    const b = await bench()
    b.layoutStore.actions.setViewportWidth(900)
    expect(b.service.canOpenToSide(sid('b'))).toBe(false)
    b.service.openToSide(sid('b'))
    expect(b.retained('b')).toEqual({})
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
  })

  it('AC-4 a reload brings back the split, its focused side and its divider position', async () => {
    localStorage.setItem(SPLIT_STORAGE_KEY, JSON.stringify({ secondary: 'b', focused: 'secondary', ratio: 0.35 }))
    const b = await bench()
    expect(b.retained('b')).toEqual({ splitView: 1 })
    expect(b.layout.mainSplit.getSnapshot()).toMatchObject({ shown: true, ratio: 0.35, focused: 'secondary' })
    expect(b.service.split.getSnapshot()).toMatchObject({ reference: { sessionId: 'b' }, focused: 'secondary' })
  })

  it('AC-4 drops a saved split whose Session is gone or is the main one', async () => {
    localStorage.setItem(SPLIT_STORAGE_KEY, JSON.stringify({ secondary: 'gone', focused: 'secondary', ratio: 0.35 }))
    const gone = await bench()
    expect(gone.layout.mainSplit.getSnapshot().shown).toBe(false)
    expect(gone.saved()).toEqual({ focused: 'primary', ratio: 0.35 })
    localStorage.setItem(SPLIT_STORAGE_KEY, JSON.stringify({ secondary: 'a', focused: 'primary', ratio: 0.5 }))
    const same = await bench()
    expect(same.retained('a')).toEqual({ mainView: 1 })
    expect(same.layout.mainSplit.getSnapshot().shown).toBe(false)
  })

  it('closing either side returns to one column showing the other', async () => {
    const b = await bench({ tabs: ['a', 'b', 'c'] })
    b.service.openToSide(sid('b'))
    b.service.closeTab(sid('b'))
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
    expect(b.retained('a')).toEqual({ mainView: 1 })
    expect(b.service.tabs.getSnapshot().ids).toEqual(['a', 'c'])

    b.service.openToSide(sid('c'))
    b.service.closeTab(sid('a'))
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
    expect(b.retained('c')).toEqual({ mainView: 1 })
    expect(b.retained('a')).toEqual({})

    b.service.openToSide(sid('b'))
    b.service.closeTabs(sid('c'), 'others')
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
    expect(b.retained('b')).toEqual({})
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

  it('archiving either side closes the split; an archived second Session leaves it', async () => {
    const b = await bench({ tabs: ['a', 'b', 'c'] })
    b.service.openToSide(sid('b'))
    await b.service.archiveSession(sid('b'))
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
    expect(b.retained('b')).toEqual({})

    b.service.openToSide(sid('c'))
    await b.service.archiveSession(sid('a'))
    expect(b.retained('c')).toEqual({ mainView: 1 })
    expect(b.layout.mainSplit.getSnapshot().shown).toBe(false)
  })

  it('releases the second Session when the service is disposed', async () => {
    const b = await bench()
    b.service.openToSide(sid('b'))
    await b.ctx.fiber.dispose()
    expect(b.retained('b')).toEqual({})
  })
})

describe('split seat', () => {
  const t = makeTranslate(en)
  const reference = { sessionId: sid('b') } as SessionReference

  function seat(overrides: Partial<SplitSessionSeatProps> = {}, wrapped = true) {
    const split = createSnapshotStore<SessionSplitView>({ reference, focused: 'secondary' })
    const list = createSnapshotStore(sessionList([summary('b'), summary('n', { blank: true })]))
    const setRatio = vi.fn()
    const closeSplit = vi.fn()
    const renderSlot = vi.fn(() => <div data-testid="split-conversation" />)
    const SessionProvider = ({ children, session }: { children: ReactNode; session?: SessionReference | undefined }) => (
      <div data-testid="provider" data-session={session?.sessionId}>{children}</div>
    )
    const props = {
      ratio: 0.5, solo: false, setRatio, useSplit: bindSnapshotSelector(split), useSessions: bindSnapshotSelector(list),
      closeSplit, renderSlot, SessionProvider, t, ...overrides,
    }
    const element = <SplitSessionSeat {...props as SplitSessionSeatProps} />
    const view = render(wrapped ? <div data-main-split="split">{element}</div> : element)
    return { split, setRatio, closeSplit, renderSlot, view }
  }

  it('AC-1 binds the second Session explicitly and closes from its header', async () => {
    const s = seat()
    expect(screen.getByTestId('provider').getAttribute('data-session')).toBe('b')
    expect(screen.getByTestId('split-conversation')).toBeTruthy()
    expect(screen.getByRole('region', { name: en['split.pane'] }).textContent).toContain('title b')
    fireEvent.click(screen.getByRole('button', { name: en['split.close'] }))
    expect(s.closeSplit).toHaveBeenCalledOnce()
    act(() => { s.split.set({ reference: { sessionId: sid('n') } as SessionReference, focused: 'primary' }) })
    expect(screen.getByRole('region').textContent).toContain(en['tabs.new'])
    act(() => { s.split.set({ reference: { sessionId: sid('unknown') } as SessionReference, focused: 'primary' }) })
    expect(screen.getByRole('region').textContent).toContain('unknown')
    act(() => { s.split.set({ reference: undefined, focused: 'primary' }) })
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('AC-1 resizes through the divider by pointer and keyboard, clamped by ui-dockkit', async () => {
    const s = seat()
    const divider = screen.getByRole('separator', { name: en['split.divider'] })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 600))
    Element.prototype.setPointerCapture = vi.fn()
    fireEvent.pointerDown(divider, { pointerId: 1, clientX: 500, button: 0 })
    expect(divider.hasAttribute('data-dragging')).toBe(true)
    fireEvent.pointerDown(divider, { pointerId: 2, clientX: 500, button: 0 })
    fireEvent.pointerMove(divider, { pointerId: 2, clientX: 900 })
    fireEvent.pointerMove(divider, { pointerId: 1, clientX: 600 })
    expect(s.setRatio).toHaveBeenLastCalledWith(0.6)
    fireEvent.pointerUp(divider, { pointerId: 2 })
    fireEvent.pointerUp(divider, { pointerId: 1 })
    expect(divider.hasAttribute('data-dragging')).toBe(false)
    fireEvent.pointerDown(divider, { pointerId: 3, clientX: 500, button: 2 })
    expect(divider.hasAttribute('data-dragging')).toBe(false)
    fireEvent.keyDown(divider, { key: 'ArrowRight' })
    expect(s.setRatio).toHaveBeenLastCalledWith(0.55)
    fireEvent.keyDown(divider, { key: 'ArrowLeft' })
    expect(s.setRatio).toHaveBeenLastCalledWith(0.45)
    fireEvent.keyDown(divider, { key: 'Home' })
    expect(s.setRatio.mock.calls.at(-1)?.[0]).toBeCloseTo(0.12)
    fireEvent.keyDown(divider, { key: 'End' })
    expect(s.setRatio.mock.calls.at(-1)?.[0]).toBeCloseTo(0.88)
    const calls = s.setRatio.mock.calls.length
    fireEvent.keyDown(divider, { key: 'Enter' })
    expect(s.setRatio).toHaveBeenCalledTimes(calls)
  })

  it('AC-3 a solo seat on a narrow frame draws no divider; a detached seat does not start a drag', async () => {
    seat({ solo: true })
    expect(screen.queryByRole('separator')).toBeNull()
    cleanup()
    const s = seat()
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 0))
    fireEvent.pointerDown(screen.getByRole('separator'), { pointerId: 1, clientX: 10, button: 0 })
    expect(screen.getByRole('separator').hasAttribute('data-dragging')).toBe(false)
    expect(s.setRatio).not.toHaveBeenCalled()
    cleanup()
    seat({}, false)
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

describe('tab menu and active tab', () => {
  const t = makeTranslate(en)

  function tabBar(split: SessionSplitView, canOpen = true) {
    const tabs = createSnapshotStore({ ids: [sid('a'), sid('b')], pinned: [], closed: [] })
    const list = createSnapshotStore(sessionList([summary('a', { retainedBy: { mainView: 1 } }), summary('b')]))
    const statuses = createSnapshotStore<ReadonlyMap<SessionId, SessionStatus>>(new Map())
    const workspaces = createSnapshotStore(workspaceList(['a', 'b']))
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

  it('AC-1 opens a tab to the side from its context menu', async () => {
    const bar = tabBar({ reference: undefined, focused: 'primary' })
    const tab = screen.getAllByRole('tab')[1]!
    fireEvent.contextMenu(tab.parentElement!)
    fireEvent.click(screen.getByRole('menuitem', { name: en['split.openToSide'] }))
    expect(bar.canOpenToSide).toHaveBeenCalledWith('b')
    expect(bar.openToSide).toHaveBeenCalledWith('b')
  })

  it('AC-3 disables Open to the side when the split is unavailable', async () => {
    tabBar({ reference: undefined, focused: 'primary' }, false)
    fireEvent.contextMenu(screen.getAllByRole('tab')[1]!.parentElement!)
    const item = screen.getByRole('menuitem', { name: en['split.openToSide'] })
    expect(item.hasAttribute('disabled') || item.getAttribute('aria-disabled') === 'true').toBe(true)
  })

  it('AC-2 the active tab follows the focused side and the other visible side is marked', async () => {
    const bar = tabBar({ reference: { sessionId: sid('b') } as SessionReference, focused: 'secondary' })
    const strip = screen.getByRole('tablist')
    const [a, b] = within(strip).getAllByRole('tab')
    expect(b!.getAttribute('aria-selected')).toBe('true')
    expect(a!.getAttribute('aria-selected')).toBe('false')
    expect(a!.parentElement!.hasAttribute('data-tab-visible')).toBe(true)
    act(() => { bar.splitStore.set({ reference: { sessionId: sid('b') } as SessionReference, focused: 'primary' }) })
    expect(a!.getAttribute('aria-selected')).toBe('true')
    expect(b!.parentElement!.hasAttribute('data-tab-visible')).toBe(true)
    act(() => { bar.panel.set({ activePanelId: 'settings' as never }) })
    expect(b!.parentElement!.hasAttribute('data-tab-visible')).toBe(false)
  })
})
