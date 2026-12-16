// @vitest-environment jsdom
/** Session drafts in the sidebar and on tabs (specs/client/0010). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import { en as commonEn } from '@squidharness/squid-client-locale/src/locales/en.ts'
import type { SessionListState, SessionSummary } from '@squidharness/squid-api-session-controller/client'
import type { WorkspaceId, WorkspaceSnapshot, WorkspaceView } from '@squidharness/squid-api-workspace-controller/client'
import type { SessionId } from '@squidharness/squid-session/types'
import { DraftIndex } from '@squidharness/squid-client-ui-conversation/src/client/draft-index.ts'
import { deriveFlat, deriveGroups, type SessionNode, type SessionRowState } from '../src/client/tree.ts'
import { SessionNodeItem } from '../src/client/rows/Rows.tsx'
import { SessionTabBar } from '../src/client/tabs/SessionTabBar.tsx'
import { createWorkspaceViewStore } from '../src/client/stores.ts'
import { en } from '../src/client/locales.ts'

const t = makeTranslate(en, commonEn) as never
const sid = (id: string) => id as SessionId

afterEach(cleanup)
beforeEach(() => { localStorage.clear() })

function summary(id: string, overrides: Partial<SessionSummary> = {}): SessionSummary {
  return { id: sid(id), title: id, displayTitle: id, running: false, blank: false, updatedAt: 1, retainedBy: {}, ...overrides }
}

function list(...items: SessionSummary[]): SessionListState {
  return { ids: items.map(item => item.id), byId: Object.fromEntries(items.map(item => [item.id, item])), phase: 'ready', projectionsBySession: {} }
}

const workspace = (id: string, sessionIds: string[]): WorkspaceView => ({
  workspaceId: id as WorkspaceId, path: `/projects/${id}`, title: id, sessionIds: sessionIds.map(sid),
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
})

const rows = (drafts: Record<string, string>, draftsOnly = false): SessionRowState => ({
  pinnedSessionIds: [], archivedSessionIds: [], archivedFilter: 'default', drafts, draftsOnly,
})

function row(node: SessionNode) {
  return render(
    <SessionNodeItem node={node} currentId={undefined} now={2} onOpen={vi.fn()} onRenameRequest={vi.fn()} renderSlot={() => null} t={t} />,
  )
}

function tabBar(drafts: Record<string, string>) {
  const sessions = [summary('a', { retainedBy: { mainView: 1 } }), summary('b')]
  const hook = <T,>(value: T) => (selector: (state: T) => unknown) => selector(value)
  const workspaces: WorkspaceSnapshot = {
    items: [workspace('w', ['a', 'b'])], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  }
  const props = {
    activate: vi.fn(), close: vi.fn(), closeMany: vi.fn(), move: vi.fn(), setPinned: vi.fn(), startSession: vi.fn(), copyId: vi.fn(),
    useTabs: hook({ ids: [sid('a'), sid('b')], pinned: [], closed: [] }),
    useSessions: hook(list(...sessions)),
    useSessionStatus: hook(new Map()),
    useWorkspaces: hook(workspaces),
    usePanelInfo: hook({ activePanelId: null }),
    useDrafts: hook(drafts),
    useSplit: hook({ reference: undefined, focused: 'primary' }),
    canOpenToSide: () => false,
    openToSide: vi.fn(),
    t,
  } as Parameters<typeof SessionTabBar>[0]
  return render(<SessionTabBar {...props} />)
}

describe('draft index (ui-conversation)', () => {
  it('AC-1 AC-3 keeps the first non-blank line of non-empty drafts and drops sent, cleared or blank ones', () => {
    localStorage.setItem('squid.conversation.stored', JSON.stringify({ draft: '\n  first line  \nsecond', view: null }))
    localStorage.setItem('squid.conversation.blank', JSON.stringify({ draft: '   \n  ', view: null }))
    localStorage.setItem('squid.other', 'x')
    const index = new DraftIndex()
    expect(index.source.getSnapshot()).toEqual({ stored: 'first line' })

    const seen = vi.fn()
    index.source.subscribe(seen)
    index.record(sid('typed'), { text: 'fix the chip', references: [] })
    expect(index.source.getSnapshot()).toEqual({ stored: 'first line', typed: 'fix the chip' })
    // An unchanged first line publishes nothing.
    const before = index.source.getSnapshot()
    index.record(sid('typed'), { text: 'fix the chip\nmore', references: [] })
    expect(index.source.getSnapshot()).toBe(before)
    // Sending clears the composer, which persists an empty draft.
    index.record(sid('typed'), { text: '', references: [] })
    index.record(sid('stored'), { text: ' \n\t', references: [] })
    expect(index.source.getSnapshot()).toEqual({})
    expect(seen).toHaveBeenCalledTimes(3)

    index.record(sid('long'), { text: 'x'.repeat(200), references: [] })
    expect(index.source.getSnapshot()['long']).toHaveLength(120)
  })
})

describe('draft marks', () => {
  it('AC-1 projects the draft line onto sidebar rows', () => {
    const sessions = list(summary('drafted'), summary('plain'))
    const flat = deriveFlat(sessions, [sid('drafted'), sid('plain')], rows({ drafted: 'half a thought' }), new Map())
    expect(flat.map(node => node.draft)).toEqual(['half a thought', undefined])
    const groups = deriveGroups(sessions, [workspace('w', ['drafted', 'plain'])], rows({ drafted: 'half a thought' }), new Map(), { expandedGroups: ['w'] })
    expect(groups[0]!.sessions.map(node => node.draft)).toEqual(['half a thought', undefined])
  })

  it('AC-1 shows the draft mark with a text label on the row, the glyph painted', () => {
    row({
      id: sid('drafted'), title: 'Drafted', blank: false, running: false, runningSubagentCount: 0,
      completed: false, pinned: false, archived: false, updatedAt: 1, draft: 'half a thought',
    })
    const mark = screen.getByRole('img', { name: 'Unsent draft' })
    expect(mark.getAttribute('title')).toBe('Unsent draft')
    expect(mark.textContent).toBe('')
  })

  it('AC-1 lists the draft first line in the row hover card', () => {
    vi.useFakeTimers()
    try {
      const node: SessionNode = {
        id: sid('drafted'), title: 'Drafted', blank: false, running: false, runningSubagentCount: 0,
        completed: false, pinned: false, archived: false, updatedAt: 1, draft: 'half a thought',
      }
      const { container } = row(node)
      fireEvent.pointerEnter(container.firstElementChild as HTMLElement)
      act(() => { vi.advanceTimersByTime(800) })
      expect(screen.getByText('half a thought')).toBeTruthy()
      expect(screen.getByText('Draft')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('AC-1 marks the tab of a Session with a draft, with a text label', () => {
    tabBar({ b: 'later' })
    const [first, second] = screen.getAllByRole('tab')
    expect(first!.querySelector('[data-draft-mark]')).toBeNull()
    expect(second!.querySelector('[data-draft-mark]')).not.toBeNull()
    expect(second!.textContent).toContain(', Unsent draft')
    expect(second!.getAttribute('title')).toContain('Unsent draft')
  })

  it('AC-3 removes the row and tab marks once the draft is sent or cleared', () => {
    row({
      id: sid('sent'), title: 'Sent', blank: false, running: false, runningSubagentCount: 0,
      completed: false, pinned: false, archived: false, updatedAt: 1,
    })
    expect(screen.queryByRole('img', { name: 'Unsent draft' })).toBeNull()
    cleanup()
    tabBar({})
    expect(document.querySelector('[data-draft-mark]')).toBeNull()
  })
})

describe('Only drafts filter', () => {
  it('AC-2 lists only Sessions with drafts and drops Workspaces without one', () => {
    const sessions = list(summary('drafted'), summary('plain'), summary('loose'), summary('loose-draft'))
    const workspaces = [workspace('w', ['drafted', 'plain']), workspace('empty', ['other'])]
    const filter = rows({ drafted: 'x', 'loose-draft': 'y' }, true)
    const groups = deriveGroups(sessions, workspaces, filter, new Map(), { expandedGroups: ['w', ''] })
    expect(groups.map(group => [group.key, group.sessions.map(node => node.id)])).toEqual([
      ['w', ['drafted']],
      ['', ['loose-draft']],
    ])
    expect(deriveFlat(sessions, sessions.ids, filter, new Map()).map(node => node.id)).toEqual(['drafted', 'loose-draft'])
    // Off: every Session is listed again.
    expect(deriveFlat(sessions, sessions.ids, rows({ drafted: 'x' }), new Map())).toHaveLength(4)
  })

  it('AC-2 stores the filter choice with the view options', () => {
    const store = createWorkspaceViewStore().create()
    expect(store.getSnapshot().draftsOnly).toBeUndefined()
    store.actions.setDraftsOnly(true)
    expect(store.getSnapshot().draftsOnly).toBe(true)
    store.actions.setDraftsOnly(false)
    expect(store.getSnapshot().draftsOnly).toBe(false)
  })
})
