// @vitest-environment jsdom
/** FontSizeRow behavior: value display, arrow clicks drive setFontSize,
 * bound-value arrows disable, display follows the store mirror. */
import type { GlobalStandardProps } from '@squidharness/squid-client-ui-slots'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionListState } from '@squidharness/squid-api-session-controller/client'
import type { WorkspaceSnapshot } from '@squidharness/squid-api-workspace-controller/client'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import { bindSnapshotSelector } from '@squidharness/squid-client-test-runtime'
import { FontSizeRow } from '../src/client/FontSizeRow.tsx'
import type { FontSizeRowComponentProps } from '../src/client/FontSizeRow.tsx'
import { createFontRowStore } from '../src/client/settings-store.ts'
import type { FontRole } from '../src/theme-settings.ts'

// Every fixture carries the resource hook the resources plugin merges into GlobalStandardProps.
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined, reload: () => {} })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId: null })

afterEach(cleanup)

const COPY: Record<string, string> = {
  'fontSize.text.title': 'Font size',
  'fontSize.text.description': 'Only affects conversation content',
  'fontSize.text.increase': 'Increase font size',
  'fontSize.text.decrease': 'Decrease font size',
  'fontSize.terminal.increase': 'Increase terminal font size',
  'fontSize.terminal.decrease': 'Decrease terminal font size',
  'fontSize.terminal.title': 'Terminal font size',
  'fontSize.preview': 'Preview text',
  'reset': 'Reset',
}

/** Empty global standard-kit hooks (the row reads neither). */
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

type AttentionSnapshot = Parameters<Parameters<FontSizeRowComponentProps['useSessionStatus']>[0]>[0]
const noAttention: AttentionSnapshot = new Map()
const useSessionStatus: FontSizeRowComponentProps['useSessionStatus'] = selector => selector(noAttention)

function mount(fontSize = 14, role: FontRole = 'text', saved?: () => void) {
  // Real store instance — the sanctioned zero-machinery path for tests.
  const store = createFontRowStore().create()
  store.actions.sync({ text: 14, code: 11, terminal: 13, [role]: fontSize }, { text: '', code: '', terminal: '' }, 0)
  const setFontSize = vi.fn()
  const props: FontSizeRowComponentProps = {
    useSessions: emptySessions(),
    useSessionStatus,
    usePanelInfo, useSessionRetainInfo: () => undefined, useResource,
    useWorkspaces: emptyWorkspaces(),
    useStore: bindSnapshotSelector(store),
    actions: store.actions,
    t: (key: string, params?: Record<string, unknown>) => (key === 'reset.label' ? `Reset ${String(params?.row)}` : COPY[key] ?? key),
    role,
    setFontSize,
    ...saved === undefined ? {} : { saved },
  }
  render(<FontSizeRow {...props} />)
  return { store, setFontSize }
}

const arrow = (name: string): HTMLButtonElement =>
  screen.getByRole('button', { name }) as HTMLButtonElement

describe('FontSizeRow', () => {
  it('renders the title and the current size with both arrows enabled mid-range', () => {
    mount(14)
    expect(screen.getByText('Font size')).toBeDefined()
    expect(screen.getByText('Only affects conversation content')).toBeDefined()
    expect(screen.getByText('14')).toBeDefined()
    expect(arrow('Increase font size').disabled).toBe(false)
    expect(arrow('Decrease font size').disabled).toBe(false)
  })

  it('arrow clicks step by 1; display follows the store mirror, not the click echo', () => {
    const b = mount(14)
    fireEvent.click(arrow('Increase font size'))
    expect(b.setFontSize).toHaveBeenCalledWith(15)
    // No store write yet: the display is unchanged.
    expect(screen.getByText('14')).toBeDefined()
    act(() => { b.store.actions.sync({ text: 15, code: 11, terminal: 13 }, { text: '', code: '', terminal: '' }, 1) })
    expect(screen.getByText('15')).toBeDefined()
    fireEvent.click(arrow('Decrease font size'))
    expect(b.setFontSize).toHaveBeenCalledWith(14)
  })

  it('disables the outward arrow at each bound', () => {
    const b = mount(21)
    fireEvent.click(arrow('Increase font size'))
    expect(b.setFontSize).toHaveBeenCalledWith(22)
    act(() => { b.store.actions.sync({ text: 22, code: 11, terminal: 13 }, { text: '', code: '', terminal: '' }, 1) })
    expect(screen.getByText('22')).toBeDefined()
    expect(arrow('Increase font size').disabled).toBe(true)
    expect(arrow('Decrease font size').disabled).toBe(false)
    cleanup()
    const c = mount(11)
    fireEvent.click(arrow('Decrease font size'))
    expect(c.setFontSize).toHaveBeenCalledWith(10)
    act(() => { c.store.actions.sync({ text: 10, code: 11, terminal: 13 }, { text: '', code: '', terminal: '' }, 1) })
    expect(screen.getByText('10')).toBeDefined()
    expect(arrow('Increase font size').disabled).toBe(false)
    expect(arrow('Decrease font size').disabled).toBe(true)
  })

  it('reads its own role and bounds from the shared store', () => {
    const b = mount(20, 'terminal')
    expect(screen.getByText('20')).toBeDefined()
    expect(arrow('Increase terminal font size').disabled).toBe(true)
    fireEvent.click(arrow('Decrease terminal font size'))
    expect(b.setFontSize).toHaveBeenCalledWith(19)
  })

  it('AC-18 previews conversation text at the chosen size, live', () => {
    const b = mount(14)
    const preview = screen.getByText('Preview text')
    expect(preview.style.fontSize).toBe('14px')
    act(() => { b.store.actions.sync({ text: 18, code: 11, terminal: 13 }, { text: '', code: '', terminal: '' }, 1) })
    expect(screen.getByText('Preview text').style.fontSize).toBe('18px')
    cleanup()
    mount(13, 'terminal')
    expect(screen.queryByText('Preview text')).toBeNull()
  })

  it('AC-18 shows Reset only off the role default, and Reset writes the default', () => {
    const saved = vi.fn()
    const b = mount(17, 'text', saved)
    fireEvent.click(screen.getByRole('button', { name: 'Reset Font size' }))
    expect(b.setFontSize).toHaveBeenCalledWith(14)
    expect(saved).toHaveBeenCalledOnce()
    act(() => { b.store.actions.sync({ text: 14, code: 11, terminal: 13 }, { text: '', code: '', terminal: '' }, 1) })
    expect(screen.queryByRole('button', { name: 'Reset Font size' })).toBeNull()
    cleanup()
    const c = mount(15, 'terminal')
    fireEvent.click(screen.getByRole('button', { name: 'Reset Terminal font size' }))
    expect(c.setFontSize).toHaveBeenCalledWith(13)
  })

  it('AC-8 confirms each step with the Saved toast', () => {
    const saved = vi.fn()
    mount(14, 'text', saved)
    fireEvent.click(arrow('Increase font size'))
    expect(saved).toHaveBeenCalledTimes(1)
  })
})
