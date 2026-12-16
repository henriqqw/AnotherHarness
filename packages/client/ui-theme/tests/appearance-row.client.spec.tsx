// @vitest-environment jsdom
import type { GlobalStandardProps } from '@squidharness/squid-client-ui-slots'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionListState } from '@squidharness/squid-api-session-controller/client'
import type { WorkspaceSnapshot } from '@squidharness/squid-api-workspace-controller/client'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import { bindSnapshotSelector } from '@squidharness/squid-client-test-runtime'
import { AppearanceRow } from '../src/client/AppearanceRow.tsx'
import type { AppearanceRowComponentProps } from '../src/client/AppearanceRow.tsx'
import { createAppearanceRowStore } from '../src/client/settings-store.ts'
import type { ThemePreference } from '../src/client/index.ts'

// Every fixture carries the resource hook the resources plugin merges into GlobalStandardProps.
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined, reload: () => {} })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId: null })

afterEach(cleanup)

const COPY: Record<string, string> = {
  'appearance.title': 'Appearance',
  'appearance.light': 'Light',
  'appearance.dark': 'Dark',
  'appearance.system': 'System',
  'reset': 'Reset',
}

function emptySessions() {
  const store = createSnapshotStore<SessionListState>(
    { ids: [], byId: {}, phase: 'ready', projectionsBySession: {} })
  return bindSnapshotSelector(store)
}
function emptyWorkspaces() {
  const store = createSnapshotStore<WorkspaceSnapshot>({
    items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  })
  return bindSnapshotSelector(store)
}

type AttentionSnapshot = Parameters<Parameters<AppearanceRowComponentProps['useSessionStatus']>[0]>[0]
const noAttention: AttentionSnapshot = new Map()
const useSessionStatus: AppearanceRowComponentProps['useSessionStatus'] = selector => selector(noAttention)

function mount(preference: ThemePreference = 'system', saved?: () => void) {
  // Real store instance — the sanctioned zero-machinery path for tests.
  const store = createAppearanceRowStore().create()
  store.actions.sync(preference, 0)
  const setTheme = vi.fn()
  const props: AppearanceRowComponentProps = {
    useSessions: emptySessions(),
    useSessionStatus,
    usePanelInfo, useSessionRetainInfo: () => undefined, useResource,
    useWorkspaces: emptyWorkspaces(),
    useStore: bindSnapshotSelector(store),
    actions: store.actions,
    t: (key: string, params?: Record<string, unknown>) => (key === 'reset.label' ? `Reset ${String(params?.row)}` : COPY[key] ?? key),
    setTheme,
    ...saved === undefined ? {} : { saved },
  }
  render(<AppearanceRow {...props} />)
  return { store, setTheme }
}

const pressed = (name: RegExp): string | null =>
  screen.getByRole('button', { name }).getAttribute('aria-pressed')

describe('AppearanceRow', () => {
  it('renders the title and three cubes with the preference cube selected', () => {
    mount('dark')
    expect(screen.getByText('Appearance')).toBeDefined()
    expect(pressed(/Dark/)).toBe('true')
    expect(pressed(/Light/)).toBe('false')
    expect(pressed(/System/)).toBe('false')
  })

  it('click drives setTheme; selection follows the store mirror, not the click echo', () => {
    const b = mount('dark')
    fireEvent.click(screen.getByRole('button', { name: /Light/ }))
    expect(b.setTheme).toHaveBeenCalledWith('light')
    // No store write yet: selection is unchanged.
    expect(pressed(/Dark/)).toBe('true')
    act(() => { b.store.actions.sync('light', 1) })
    expect(pressed(/Light/)).toBe('true')
    expect(pressed(/Dark/)).toBe('false')
  })

  it('AC-18 shows Reset only off the default preference, and Reset writes the default', () => {
    const saved = vi.fn()
    const b = mount('dark', saved)
    const reset = screen.getByRole('button', { name: 'Reset Appearance' })
    expect(reset.textContent).toBe('Reset')
    fireEvent.click(reset)
    expect(b.setTheme).toHaveBeenCalledWith('system')
    expect(saved).toHaveBeenCalledOnce()
    act(() => { b.store.actions.sync('system', 1) })
    expect(screen.queryByRole('button', { name: 'Reset Appearance' })).toBeNull()
  })

  it('AC-8 writes a new preference once with the Saved toast, and the selected cube writes nothing', () => {
    const saved = vi.fn()
    const b = mount('system', saved)
    fireEvent.click(screen.getByRole('button', { name: /System/ }))
    expect(b.setTheme).not.toHaveBeenCalled()
    expect(saved).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Dark/ }))
    expect(b.setTheme).toHaveBeenCalledTimes(1)
    expect(saved).toHaveBeenCalledTimes(1)
  })
})
