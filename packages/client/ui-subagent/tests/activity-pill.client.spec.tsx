// @vitest-environment jsdom
/** Header pill of running subagents (specs/client/0012). */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import type { SessionListState, SessionSummary } from '@squidharness/squid-api-session-controller/client'
import type { SessionStatus, SessionStatusSnapshot } from '@squidharness/squid-client-ui-session/client'
import type { SubagentCatalogEntry } from '@squidharness/squid-subagent/client'
import type { SessionId } from '@squidharness/squid-session/types'
import {
  runningSubagents, SubagentActivityPill, type SubagentActivityPillProps,
} from '../src/client/SubagentActivityPill.tsx'
import { en, zh } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const PARENT = 'parent' as SessionId
const sid = (id: string) => id as SessionId

type Child = SubagentCatalogEntry & { running: boolean; model?: string; effort?: string; title?: string }

function listOf(children: readonly Child[]): SessionListState {
  return {
    ids: [PARENT],
    byId: Object.fromEntries(children.map((child): [SessionId, SessionSummary] => [child.id, {
      id: child.id,
      displayTitle: child.title ?? child.id,
      running: child.running,
      retainedBy: {},
      blank: false,
      updatedAt: 1,
      ...child.model === undefined ? {} : {
        projectionValues: {
          modelSelection: {
            lastUsed: { provider: 'p', model: child.model, ...child.effort === undefined ? {} : { reasoningEffort: child.effort } },
            next: null,
          },
        },
      },
    }])),
    phase: 'ready',
    projectionsBySession: {
      [PARENT]: {
        state: 'ready',
        error: null,
        values: {
          subagentCatalog: children.map(({ running: _running, model: _model, effort: _effort, title: _title, ...entry }) => entry),
        },
      },
    },
  }
}

function props(children: readonly Child[], statuses: SessionStatusSnapshot = new Map(), locale: typeof en = en) {
  const list = listOf(children)
  const unused = (): never => { throw new Error('the activity pill fixture does not provide this source') }
  const openChild = vi.fn()
  const value = {
    usePanelInfo: unused,
    useSessionRetainInfo: unused,
    useWorkspaces: unused,
    useResource: unused,
    useProjection: unused,
    useConversation: unused,
    useInput: unused,
    useChat: unused,
    useTrajectory: unused,
    useSession: unused,
    inputActions: {
      captureInsertion: unused,
      insertText: unused,
      setDraft: unused,
      persistDraft: unused,
      addAttachments: unused,
      removeAttachment: unused,
      pruneAttachments: unused,
      submit: unused,
    },
    sessionId: PARENT,
    useSessions: <T,>(select: (state: SessionListState) => T): T => select(list),
    useSessionStatus: <T,>(select: (state: SessionStatusSnapshot) => T): T => select(statuses),
    openChild,
    t: makeTranslate(locale),
  } satisfies SubagentActivityPillProps
  return value
}

const WORKER: Child = { id: sid('w'), createdAt: 1, mode: 'continuable', label: 'worker', running: true, model: 'deep-chat', effort: 'high' }
const SCOUT: Child = { id: sid('s'), createdAt: 2, mode: 'one-shot', label: 'scout', running: true, model: 'fast-chat' }
const IDLE: Child = { id: sid('i'), createdAt: 3, mode: 'one-shot', label: 'idle', running: false }

describe('subagent activity pill', () => {
  it('AC-1 shows the running direct subagent count with the shared spinner and renders nothing when none run', () => {
    const view = render(<SubagentActivityPill {...props([WORKER, SCOUT, IDLE])} />)
    const pill = screen.getByRole('button', { name: '2 subagents running' })
    expect(pill.textContent).toBe('[2agents]')
    expect(pill.querySelector('[data-state="ongoing"]')).not.toBeNull()
    view.unmount()

    const { container } = render(<SubagentActivityPill {...props([IDLE])} />)
    expect(container.innerHTML).toBe('')
  })

  it('AC-1 follows live status over the list row and drops a finished child', () => {
    const stopped: SessionStatus = { running: false, pendingInteraction: undefined, completionUnread: true }
    const started: SessionStatus = { running: true, pendingInteraction: undefined, completionUnread: false }
    const list = listOf([WORKER, IDLE])
    expect(runningSubagents(list, new Map([[WORKER.id, stopped], [IDLE.id, started]]), PARENT).map(agent => agent.id))
      .toEqual([IDLE.id])
    expect(runningSubagents(list, new Map(), sid('unknown'))).toEqual([])
    render(<SubagentActivityPill {...props([WORKER], new Map([[WORKER.id, stopped]]))} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('AC-2 lists each running subagent with name, model and effort and opens its address', () => {
    const p = props([WORKER, SCOUT, { id: sid('x'), createdAt: IDLE.createdAt, running: true, title: 'Untitled child', mode: 'unknown' }])
    render(<SubagentActivityPill {...p} />)
    fireEvent.click(screen.getByRole('button', { name: '3 subagents running' }))
    const list = screen.getByRole('list', { name: 'Running subagents' })
    const rows = within(list).getAllByRole('button')
    expect(rows.map(row => row.textContent)).toEqual([
      'workerdeep-chat · high',
      'scoutfast-chat',
      'Untitled childmodel unknown',
    ])
    fireEvent.click(within(list).getByRole('button', { name: 'Open worker (deep-chat · high)' }))
    expect(p.openChild).toHaveBeenCalledWith({ parentSessionId: PARENT, childSessionId: WORKER.id, mode: 'continuable' })
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('AC-2 opens on hover and keeps a click-pinned list open after the pointer leaves', () => {
    vi.useFakeTimers()
    render(<SubagentActivityPill {...props([WORKER])} />)
    const pill = screen.getByRole('button', { name: '1 subagent running' })
    fireEvent.mouseEnter(pill.parentElement!)
    act(() => { vi.advanceTimersByTime(200) })
    expect(screen.getByRole('list')).toBeTruthy()
    fireEvent.mouseLeave(pill.parentElement!)
    act(() => { vi.advanceTimersByTime(200) })
    expect(screen.queryByRole('list')).toBeNull()

    fireEvent.click(pill)
    fireEvent.mouseLeave(pill.parentElement!)
    act(() => { vi.advanceTimersByTime(200) })
    expect(screen.getByRole('list')).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('AC-3 names the pill by count, labels the popover list and supports keyboard dismissal', async () => {
    render(<SubagentActivityPill {...props([WORKER, SCOUT], new Map(), zh)} />)
    const pill = screen.getByRole('button', { name: '2 个子智能体正在运行' })
    expect(pill.getAttribute('aria-haspopup')).toBe('true')
    expect(pill.getAttribute('aria-expanded')).toBe('false')
    fireEvent.keyDown(pill, { key: 'ArrowDown' })
    await act(async () => { await Promise.resolve() })
    expect(pill.getAttribute('aria-expanded')).toBe('true')
    const list = screen.getByRole('list', { name: '正在运行的子智能体' })
    const rows = within(list).getAllByRole('button')
    expect(document.activeElement).toBe(rows[0])
    fireEvent.keyDown(rows[0]!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(rows[1])
    fireEvent.keyDown(rows[1]!, { key: 'Home' })
    expect(document.activeElement).toBe(rows[0])
    fireEvent.keyDown(rows[0]!, { key: 'End' })
    expect(document.activeElement).toBe(rows[1])
    fireEvent.keyDown(rows[1]!, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(rows[0])
    fireEvent.keyDown(rows[0]!, { key: 'Escape' })
    await act(async () => { await Promise.resolve() })
    expect(screen.queryByRole('list')).toBeNull()
    expect(document.activeElement).toBe(pill)
  })
})
