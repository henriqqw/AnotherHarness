// @vitest-environment jsdom
/** Settings search (spec client/0004 AC-4): rows from every page, accent-insensitive, opening and highlighting the row. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { foldSearchText, resolveSearchRows, searchSettings, type SettingsSearchEntry } from '../src/client/search.ts'
import { mount, openPanel } from './settings-root-fixture.tsx'

const INDEX: readonly SettingsSearchEntry[] = [
  { section: 'general', page: 'General', label: 'General', keywords: [] },
  { section: 'general', page: 'General', anchor: 'language', label: 'Language', keywords: ['Idioma', 'locale'] },
  { section: 'models', page: 'Models', label: 'Models', keywords: [] },
  { section: 'models', page: 'Models', anchor: 'provider:openai', label: 'OpenAI', keywords: ['API key'] },
  { section: 'usage', page: 'Usage', anchor: 'heatmap', label: 'Café hours', keywords: [] },
]

/** Pages that render their rows, the anchored one under a box-less wrapper like a General row. */
function page(_owner: unknown, only: string | undefined) {
  return (
    <div data-testid={`section-${only ?? 'all'}`}>
      <div data-settings-row="language" style={{ display: 'contents' }}><span>Language row</span></div>
      <div data-settings-row="provider:openai"><span>OpenAI card</span></div>
    </div>
  )
}

const scrolled: Element[] = []
beforeEach(() => {
  scrolled.length = 0
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this) }
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('settings search matching', () => {
  it('AC-4 matches labels and keywords, ignoring case and accents', () => {
    expect(searchSettings(INDEX, 'cafe').map(entry => entry.label)).toEqual(['Café hours'])
    expect(searchSettings(INDEX, 'IDIOMA').map(entry => entry.anchor)).toEqual(['language'])
    expect(searchSettings(INDEX, 'api KEY').map(entry => entry.anchor)).toEqual(['provider:openai'])
    expect(searchSettings(INDEX, '   ')).toEqual([])
    expect(foldSearchText('Ünïcödé')).toBe('unicode')
  })

  it('reads rows given as a list, a locale-following thunk, or not at all', () => {
    const rows = [{ anchor: 'a', label: 'A' }]
    expect(resolveSearchRows(rows)).toBe(rows)
    expect(resolveSearchRows(() => rows)).toBe(rows)
    expect(resolveSearchRows(undefined)).toEqual([])
  })
})

describe('settings search field', () => {
  it('AC-4 lists matching rows from every page and opens, scrolls to, and highlights the chosen row', () => {
    vi.useFakeTimers()
    mount({ searchEntries: INDEX, section: page })
    openPanel()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search settings' }), { target: { value: 'open' } })
    const results = screen.getByRole('group', { name: 'Search settings' })
    expect([...results.querySelectorAll('button')].map(button => button.textContent)).toEqual(['OpenAIModels'])
    fireEvent.click(screen.getByRole('button', { name: /OpenAI/ }))
    expect(screen.getByTestId('section-models')).toBeTruthy()
    const card = document.querySelector('[data-settings-row="provider:openai"]')!
    expect(scrolled).toContain(card)
    expect(card.hasAttribute('data-settings-highlight')).toBe(true)
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('')
    act(() => { vi.advanceTimersByTime(1_600) })
    expect(card.hasAttribute('data-settings-highlight')).toBe(false)
  })

  it('AC-4 scrolls the first child of a box-less row and opens a page result without a row', () => {
    mount({ searchEntries: INDEX, section: page })
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: /^Models/ }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'idioma' } })
    fireEvent.click(screen.getByRole('button', { name: /Language/ }))
    expect(screen.getByTestId('section-general')).toBeTruthy()
    expect(scrolled.map(node => node.textContent)).toEqual(['Language row'])
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'models' } })
    fireEvent.click(screen.getByRole('button', { name: 'Models' }))
    expect(screen.getByTestId('section-models')).toBeTruthy()
  })

  it('AC-4 shows the empty state when nothing matches', () => {
    mount({ searchEntries: INDEX, section: page })
    openPanel()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } })
    expect(document.querySelector('[data-empty-state]')?.textContent).toBe('No settings match')
    expect(screen.queryAllByRole('group')).toHaveLength(0)
  })
})
