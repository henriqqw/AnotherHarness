// @vitest-environment jsdom
/** Spec client/0004: the Skills page on the shared Settings anatomy, its deferred removals, and its copy. */
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UNDO_HOLD_MS } from '@squidharness/squid-client-ui-primitives'
import { en, zh } from '../src/client/locales.ts'
import { installedSkill, renderSection, sid, sourceView } from './fixtures.client.tsx'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function openCatalog(): void {
  fireEvent.click(screen.getByRole('tab', { name: en.tabCatalog }))
}

/** Choose and confirm the one destructive item in an item's ⋯ menu. */
function confirmRemoval(name: string, item: string): void {
  fireEvent.click(screen.getByRole('button', { name: `More actions for ${name}` }))
  fireEvent.click(screen.getByRole('menuitem', { name: item }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: item }))
}

describe('client/0004 Skills page', () => {
  it('AC-22: the page uses SettingsPage, SettingsSection, SettingsCard, and EmptyState', () => {
    renderSection({ installed: [installedSkill('pdf-tools', { sourceRemoved: true })] })

    const page = document.querySelector<HTMLElement>('[data-settings-page]')!
    expect(within(page).getByRole('heading', { level: 2, name: en.nav })).toBeTruthy()
    expect(within(page).getByText(en.intro)).toBeTruthy()
    expect(within(page).getByRole('heading', { level: 3, name: en.installedSection })).toBeTruthy()
    const card = document.querySelector<HTMLElement>('[data-settings-row="skill:pdf-tools"]')!
    expect(within(card).getByText('pdf-tools')).toBeTruthy()
    expect(within(card).getByText(en.sourceRemoved)).toBeTruthy()

    openCatalog()
    expect(within(page).getByRole('heading', { level: 3, name: en.addSource })).toBeTruthy()
    expect(within(page).getByRole('heading', { level: 3, name: en.sourcesSection })).toBeTruthy()
    const empty = document.querySelector<HTMLElement>('[data-empty-state]')!
    expect(within(empty).getByText(en.sourcesEmptyTitle)).toBeTruthy()
    expect(within(empty).getByText(en.sourcesEmpty)).toBeTruthy()
  })

  it('AC-22: an empty ledger and a search without matches show the shared empty state', () => {
    const { view } = renderSection()
    const empty = document.querySelector<HTMLElement>('[data-empty-state]')!
    expect(within(empty).getByText(en.installedEmptyTitle)).toBeTruthy()
    view.unmount()

    renderSection({ installed: [installedSkill('pdf-tools')] })
    fireEvent.change(screen.getByRole('searchbox', { name: en.search }), { target: { value: 'zzz' } })
    expect(within(document.querySelector<HTMLElement>('[data-empty-state]')!).getByText(en.noMatches)).toBeTruthy()
  })

  it('AC-10: removing a skill hides it behind an undo toast, and Undo restores it without writing', () => {
    const { actions } = renderSection({ installed: [installedSkill('pdf-tools'), installedSkill('notes')] })

    confirmRemoval('pdf-tools', en.remove)
    expect(document.querySelector('[data-installed-skill="pdf-tools"]')).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('Removed pdf-tools')
    fireEvent.click(screen.getByRole('button', { name: en.undo }))

    expect(document.querySelector('[data-installed-skill="pdf-tools"]')).not.toBeNull()
    act(() => { vi.advanceTimersByTime(UNDO_HOLD_MS + 2000) })
    expect(actions.remove).not.toHaveBeenCalled()
  })

  it('AC-10: a removal writes once when the undo window ends', () => {
    const { actions } = renderSection({ installed: [installedSkill('pdf-tools')] })

    confirmRemoval('pdf-tools', en.remove)
    expect(screen.getByText(en.installedEmptyTitle)).toBeTruthy()
    act(() => { vi.advanceTimersByTime(UNDO_HOLD_MS + 1000) })

    expect(actions.remove.mock.calls).toEqual([['pdf-tools']])
  })

  it('AC-10: removing a source defers its write, and the next removal writes the pending one first', () => {
    const { actions, view } = renderSection({ installed: [installedSkill('pdf-tools')], sources: [sourceView('team'), sourceView('dir')] })
    openCatalog()

    confirmRemoval('team', en.removeSource)
    expect(document.querySelector('[data-skill-source="team"]')).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('Removed source team')
    expect(actions.removeSource).not.toHaveBeenCalled()

    confirmRemoval('dir', en.removeSource)
    expect(actions.removeSource.mock.calls).toEqual([[sid('team')]])
    view.unmount()
    expect(actions.removeSource.mock.calls).toEqual([[sid('team')], [sid('dir')]])
  })

  it('AC-23: the page copy exists in English and Chinese', () => {
    const added = [
      'installedSection', 'installedEmptyTitle', 'sourcesSection', 'sourcesEmptyTitle',
      'moreActions', 'removedSkill', 'removedSource', 'undo',
    ] as const
    for (const key of added) {
      expect(en[key]).not.toBe('')
      expect(zh[key]).not.toBe('')
      expect(zh[key]).not.toBe(en[key])
    }
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  })
})
