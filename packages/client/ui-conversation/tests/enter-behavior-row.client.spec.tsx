// @vitest-environment jsdom
import type { GlobalStandardProps } from '@squidharness/squid-client-ui-slots'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { bindSnapshotSelector, makeTranslate } from '@squidharness/squid-client-test-runtime'
import type { SessionListState } from '@squidharness/squid-api-session-controller/client'
import type { WorkspaceSnapshot } from '@squidharness/squid-api-workspace-controller/client'
import type { SessionStatusSnapshot } from '@squidharness/squid-client-ui-session/client'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import { EnterBehaviorRow } from '../src/client/settings/EnterBehaviorRow.tsx'
import type { EnterBehaviorRowProps } from '../src/client/settings/EnterBehaviorRow.tsx'
import { ComposerSubmissionPolicy } from '../src/client/input/submission-policy.ts'
import { en, zh } from '../src/client/locales.ts'

// Every fixture carries the resource hook the resources plugin merges into GlobalStandardProps.
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']

afterEach(() => {
  cleanup()
  localStorage.clear()
})

function emptySessions() {
  return bindSnapshotSelector(createSnapshotStore<SessionListState>({
    ids: [], byId: {}, phase: 'ready', projectionsBySession: {},
  }))
}

function emptyWorkspaces() {
  return bindSnapshotSelector(createSnapshotStore<WorkspaceSnapshot>({
    items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  }))
}

function noPendingInteraction() {
  return bindSnapshotSelector(createSnapshotStore<SessionStatusSnapshot>(new Map()))
}

function mount(saved?: () => void, dictionary: typeof en | typeof zh = en) {
  const policy = new ComposerSubmissionPolicy()
  const setBusyEnter = vi.fn((behavior: 'queue' | 'steer') => { policy.setBusyEnter(behavior) })
  const props: EnterBehaviorRowProps = {
    usePanelInfo: selector => selector({ activePanelId: null }),
    useSessions: emptySessions(),
    useSessionStatus: noPendingInteraction(),
    useSessionRetainInfo: () => undefined,
    useResource,
    useWorkspaces: emptyWorkspaces(),
    useBusyEnter: bindSnapshotSelector(policy.busyEnter),
    setBusyEnter,
    t: makeTranslate(dictionary),
    ...saved === undefined ? {} : { saved },
  }
  render(<EnterBehaviorRow {...props} />)
  return { policy, setBusyEnter }
}

describe('EnterBehaviorRow', () => {
  it('explains the busy-only scope over Enter and Send and shows Queue by default', () => {
    mount()
    expect(screen.getByText('Send behavior while busy')).toBeDefined()
    expect(screen.getByText('What Enter and the Send button do while the agent is running; Cmd/Ctrl+Enter uses the other behavior')).toBeDefined()
    expect(screen.getByRole('button', { name: /Queue/ }).getAttribute('aria-expanded')).toBe('false')
  })

  it('selects Steer, follows later preference changes, and closes outside', () => {
    const b = mount()
    const trigger = screen.getByRole('button', { name: /Queue/ })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Steer' }))
    expect(b.setBusyEnter).toHaveBeenCalledWith('steer')
    expect(screen.getByRole('button', { name: /Steer/ })).toBeDefined()

    act(() => { b.policy.setBusyEnter('queue') })
    const queueTrigger = screen.getByRole('button', { name: /Queue/ })
    fireEvent.click(queueTrigger)
    expect(screen.getByRole('menuitem', { name: 'Steer' })).toBeDefined()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menuitem', { name: 'Steer' })).toBeNull()
  })
})

describe('EnterBehaviorRow Reset and Saved (client/0004)', () => {
  it('AC-18 shows Reset only while the behavior differs from Queue, and Reset restores Queue', () => {
    const b = mount()
    expect(document.querySelector('[data-settings-reset]')).toBeNull()
    act(() => { b.policy.setBusyEnter('steer') })
    const reset = screen.getByRole('button', { name: 'Reset Send behavior while busy' })
    expect(reset.textContent).toBe('Reset')
    fireEvent.click(reset)
    expect(b.setBusyEnter).toHaveBeenLastCalledWith('queue')
    expect(document.querySelector('[data-settings-reset]')).toBeNull()
  })

  it('AC-8 confirms each write once with Saved and writes nothing for the current value', () => {
    const saved = vi.fn()
    const b = mount(saved)
    fireEvent.click(screen.getByRole('button', { name: /Queue/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Queue' }))
    expect(b.setBusyEnter).not.toHaveBeenCalled()
    expect(saved).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Queue/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Steer' }))
    expect(saved).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Reset Send behavior while busy' }))
    expect(saved).toHaveBeenCalledTimes(2)
  })

  it('AC-23 names the Reset in Chinese', () => {
    const b = mount(undefined, zh)
    act(() => { b.policy.setBusyEnter('steer') })
    expect(screen.getByRole('button', { name: '重置繁忙时的发送行为' }).textContent).toBe('重置')
  })
})
