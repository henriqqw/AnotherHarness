// Shared fixture of the shell suites: the SettingsRoot props over mutable ledger stand-ins.
import type { ShortcutCatalogEntry } from '@squidharness/squid-client-shortcuts/client'
import type { GlobalStandardProps } from '@squidharness/squid-client-ui-slots'
import { vi } from 'vitest'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createSettingsShellStore } from '../src/client/shell-store.ts'
import { bindSnapshotSelector, makeTranslate } from '@squidharness/squid-client-test-runtime'
import type { SessionListState } from '@squidharness/squid-api-session-controller/client'
import { SessionId } from '@squidharness/squid-session/types'
import type { SettingsRootComponentProps, SettingsSectionRow } from '../src/client/shell-contract.ts'
import type { SettingsNavGroup } from '@squidharness/squid-client-ui-settings/client'
import type { SettingsSearchEntry } from '../src/client/search.ts'
import { SettingsRoot } from '../src/client/SettingsRoot.tsx'
import { en, zh } from '../src/client/locales.ts'
import type { DesktopUpdateView } from '../src/types.ts'

// Every fixture carries the resource hook the resources plugin merges into GlobalStandardProps.
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined, reload: () => {} })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId: null })

export type Row = { id: string; order: number; label: string; group?: SettingsNavGroup }

/** Groups of the shipped pages; fixture rows may name their own. */
const SHIPPED_GROUPS: Record<string, SettingsNavGroup> = {
  account: 'general', general: 'general', models: 'ai', 'agent-presets': 'ai', skills: 'ai', plugins: 'extensions', connectors: 'extensions', usage: 'data',
}
const grouped = (rows: readonly Row[]): SettingsSectionRow[] =>
  rows.map(row => ({ ...row, group: row.group ?? SHIPPED_GROUPS[row.id] ?? 'extensions' }))
type Step = { id: string; order: number }

/** Slot-content stand-ins: the shell renders whatever the seats contribute. */
const SEAT_CONTENT: Record<string, string> = {
  'settings.trigger': 'Settings',
  'settings.header': 'Settings Title',
  'settings.action': 'Open configuration file',
  'settings.close': 'Close',
}

type AttentionSnapshot = Parameters<Parameters<SettingsRootComponentProps['useSessionStatus']>[0]>[0]
type ConnectionSnapshot = Parameters<Parameters<SettingsRootComponentProps['useConnectionState']>[0]>[0]
const noAttention: AttentionSnapshot = new Map()
const useSessionStatus: SettingsRootComponentProps['useSessionStatus'] = selector => selector(noAttention)

/**
 * Mount the shell over mutable ledger stand-ins.
 * @param options - fixture rows, steps, attention, search index, and section stand-in.
 * @returns the view and the levers that play ledger, connection, and attention changes.
 */
export function mount({
  shortcuts = [],
  wide = true,
  dictionary = en,
  connectionState = 'connected',
  desktopUpdate = { failed: false, opening: false },
  onboardingActive = true,
  mainView = true,
  rows = [
    { id: 'general', order: 0, label: 'General' },
    { id: 'models', order: 10, label: 'Models' },
    { id: 'agent-presets', order: 20, label: 'Agent presets' },
  ],
  steps = [
    { id: 'welcome', order: -100 },
    { id: 'credential', order: 0 },
  ],
  attention = new Set<string>(),
  searchEntries = [],
  section,
}: {
  attention?: ReadonlySet<string>
  searchEntries?: readonly SettingsSearchEntry[]
  /** Section content stand-in; receives the owner share the shell passes. */
  section?: (owner: Parameters<SettingsRootComponentProps['renderSlot']>[1], only: string | undefined) => ReactNode
  shortcuts?: readonly ShortcutCatalogEntry[]
  wide?: boolean
  dictionary?: typeof en | typeof zh
  connectionState?: ConnectionSnapshot
  desktopUpdate?: DesktopUpdateView
  onboardingActive?: boolean
  mainView?: boolean
  rows?: Row[]
  steps?: Step[]
} = {}) {
  // Mutable row source standing in for the bound useSections hook; bump()
  // plays a ledger change through the same observable contract.
  let current = grouped(rows)
  let currentAttention = attention
  const attentionListeners = new Set<() => void>()
  let currentConnectionState = connectionState
  const listeners = new Set<() => void>()
  const connectionListeners = new Set<() => void>()
  const reconnect = vi.fn()
  const renderSlot = vi.fn(
    ((key: string, _owner: unknown, opts?: { only?: string; fallback?: ReactNode }) => {
      if (key === 'settings.section') return section?.(_owner as never, opts?.only) ?? <div data-testid={`section-${opts?.only ?? 'all'}`} />
      return SEAT_CONTENT[key] ?? opts?.fallback
    }) as SettingsRootComponentProps['renderSlot'],
  )
  const activeId = SessionId('active-session')
  const sessions: SessionListState = {
    ids: [activeId],
    byId: {
      [activeId]: {
        id: activeId,
        displayTitle: 'Active',
        blank: onboardingActive,
        running: false,
        retainedBy: mainView ? { mainView: 1 } : {},
        updatedAt: 0,
      },
    },
    phase: 'ready', projectionsBySession: {},
  }
  const unusedHook = (() => { throw new Error('unused by SettingsRoot') }) as never
  const shell = createSettingsShellStore().create()
  const props: SettingsRootComponentProps = {
    useStore: bindSnapshotSelector(shell), actions: shell.actions,
    useShortcuts: select => select(shortcuts),
    useSessions: select => select(sessions),
    useSessionStatus,
    usePanelInfo, useSessionRetainInfo: () => undefined, useResource,
    useWorkspaces: unusedHook,
    wide,
    reconnect,
    openDesktopUpdate: () => {},
    useDesktopUpdate: select => select(desktopUpdate),
    t: makeTranslate(dictionary),
    useConnectionState: (select) => {
      const [, force] = useState(0)
      useEffect(() => {
        const listener = () => { force(n => n + 1) }
        connectionListeners.add(listener)
        return () => { connectionListeners.delete(listener) }
      }, [])
      return select(currentConnectionState)
    },
    useOnboardingSteps: select => select(steps),
    searchIndex: () => searchEntries,
    useAttention: (select) => {
      const [, force] = useState(0)
      useEffect(() => {
        const listener = () => { force(n => n + 1) }
        attentionListeners.add(listener)
        return () => { attentionListeners.delete(listener) }
      }, [])
      return select(currentAttention)
    },
    useSections: (select) => {
      const [, force] = useState(0)
      useEffect(() => {
        const listener = () => { force(n => n + 1) }
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      }, [])
      return select(current)
    },
    renderSlot,
  }
  const view = render(<SettingsRoot {...props} />)
  const bump = (next: Row[]) => {
    act(() => {
      current = grouped(next)
      for (const fn of [...listeners]) fn()
    })
  }
  const setConnectionState = (next: typeof currentConnectionState) => {
    act(() => {
      currentConnectionState = next
      for (const fn of [...connectionListeners]) fn()
    })
  }
  const setDesktopUpdate = (next: DesktopUpdateView) => {
    desktopUpdate = next
    view.rerender(<SettingsRoot {...props} />)
  }
  const setShortcuts = (next: readonly ShortcutCatalogEntry[]) => {
    shortcuts = next
    view.rerender(<SettingsRoot {...props} />)
  }
  /** Turn the mounted Session blank, which is what makes an onboarding step appear. */
  const setOnboardingActive = (next: boolean) => {
    const session = sessions.byId[activeId]
    if (session === undefined) throw new Error('expected the mounted Session')
    act(() => { sessions.byId[activeId] = { ...session, blank: next } })
    view.rerender(<SettingsRoot {...props} />)
  }
  const setAttention = (next: ReadonlySet<string>) => {
    act(() => {
      currentAttention = next
      for (const fn of [...attentionListeners]) fn()
    })
  }
  return {
    view, renderSlot, bump, listeners, reconnect, setConnectionState, setDesktopUpdate, setShortcuts, setOnboardingActive,
    setAttention, shell,
  }
}

/**
 * Open the panel through the trigger.
 * @returns the trigger, which keeps focus return.
 */
export function openPanel() {
  const trigger = screen.getByRole('button', { name: 'Settings' })
  trigger.focus()
  fireEvent.click(trigger)
  return trigger
}
