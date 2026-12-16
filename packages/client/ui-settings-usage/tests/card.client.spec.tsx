// @vitest-environment jsdom
/** The Usage page as Settings renders it (session/0002 AC-4, AC-6, AC-7, AC-10; client/0004 AC-7, AC-21, AC-23, AC-24). */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector } from '@squidharness/squid-client-test-runtime'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import { monthLabels, UsageSection, type UsageSectionProps } from '../src/client/UsageSection.tsx'
import type { UsageSectionState } from '../src/client/usage-controller.ts'
import { en, zh, type UsageSettingsLocaleKey } from '../src/client/locales.ts'
import { heatmap, modelRow, summary, totals, unroutedRow } from './summary-fixture.client.ts'

/** Reports a fixed bubble size at once, so a Tooltip places and shows its bubble. */
class SizedResizeObserver implements ResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(target: Element): void {
    const size = { inlineSize: 200, blockSize: 40 }
    this.callback([{
      target, borderBoxSize: [size], contentBoxSize: [size], devicePixelContentBoxSize: [size],
      contentRect: new DOMRect(0, 0, size.inlineSize, size.blockSize),
    }], this)
  }
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => { vi.stubGlobal('ResizeObserver', SizedResizeObserver) })
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

type Dictionary = Record<UsageSettingsLocaleKey, string>

/** The section translator over one dictionary plus the shared number words. */
function translator(dictionary: Dictionary) {
  const common: Record<string, string> = { 'number.thousand': '{value}K', 'number.million': '{value}M' }
  return (key: string, params: Record<string, unknown> = {}) => {
    const template = (dictionary as Record<string, string>)[key] ?? common[key]
    if (template === undefined) throw new Error(`missing key ${key}`)
    return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]))
  }
}

function renderSection(partial: Partial<UsageSectionState> & Pick<UsageSectionState, 'summary' | 'failed'>, dictionary: Dictionary = en) {
  const state: UsageSectionState = { period: '84d', providers: new Set(), ...partial }
  const store = createSnapshotStore<UsageSectionState>(state)
  const load = vi.fn()
  const setPeriod = vi.fn()
  const openProvider = vi.fn()
  const useUsageSection = bindSnapshotSelector(store)
  const props = { t: translator(dictionary), load, setPeriod, openProvider, useUsageSection } as UsageSectionProps
  render(<UsageSection {...props} />)
  return { load, store, setPeriod, openProvider }
}

const busy = summary({
  today: totals({ totalTokens: 1_250, requests: 1 }),
  week: totals({ totalTokens: 2_400_000, requests: 12 }),
  allTime: totals({ totalTokens: 9_000_000, requests: 40 }),
  periodTotals: totals({
    inputTokens: 300, cacheReadTokens: 100, cacheWriteTokens: 600, totalTokens: 2_400_000, requests: 20,
    decodeTokens: 900, decodeMs: 3_000, ttftMs: 3_600, ttftSteps: 2,
  }),
  heatmap: heatmap({ '2026-03-28': [2, 500], '2026-03-29': [4, 1_250] }),
  streak: { current: 1, best: 6 },
  models: [
    modelRow({
      requests: 1_234, inputTokens: 300, cacheReadTokens: 100, totalTokens: 12_345,
      decodeTokens: 80, decodeMs: 4_000, ttftMs: 420, ttftSteps: 1,
    }),
    modelRow({ kind: 'compaction', totalTokens: 900, requests: 1, reasoningRequests: 1, reasoningTokens: 40 }),
    unroutedRow({ requests: 2 }),
  ],
})

describe('UsageSection', () => {
  it('loads when it opens and shows the dither skeleton once the load outlasts 150ms (client/0006 AC-4)', () => {
    vi.useFakeTimers()
    try {
      const { load } = renderSection({ summary: null, failed: false })
      expect(load).toHaveBeenCalledOnce()
      expect(screen.queryByRole('status')).toBeNull()
      act(() => { vi.advanceTimersByTime(150) })
      const skeleton = screen.getByRole('status', { name: en.loading })
      expect(skeleton.getAttribute('aria-busy')).toBe('true')
      expect(skeleton.getAttribute('data-pixel-skeleton')).toBe('block')
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers a retry when the summary failed, keeping an earlier summary shown', () => {
    const { load } = renderSection({ summary: null, failed: true })
    expect(screen.queryByRole('status')).toBeNull()
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: en.retry }))
    expect(load).toHaveBeenCalledTimes(2)
    cleanup()

    renderSection({ summary: busy, failed: true })
    expect(screen.getByRole('alert').textContent).toContain(en.loadFailed)
    expect(screen.getByText(en.today)).toBeTruthy()
  })

  it('shows totals with request counts and streaks in days', () => {
    renderSection({ summary: busy, failed: false })
    expect(screen.getByText('Last 84 days').parentElement!.textContent).toBe('Last 84 days2.4M20 requests')
    const today = screen.getByText(en.today).parentElement!
    expect(today.textContent).toBe('Today1.3K1 request')
    expect(within(today).getByTitle('1,250').textContent).toBe('1.3K')
    expect(screen.getByText(en.week).parentElement!.textContent).toBe('This week2.4M12 requests')
    expect(screen.getByText(en.currentStreak).parentElement!.textContent).toBe('Current streak1 day')
    expect(screen.getByText(en.bestStreak).parentElement!.textContent).toBe('Best streak6 days')
  })

  it('AC-4: lays out 84 days in 12 week columns, each named by date and total', () => {
    renderSection({ summary: busy, failed: false })
    const grid = screen.getByRole('list', { name: 'Daily tokens, last 84 days' })
    const weeks = grid.querySelectorAll(':scope > li')
    expect(weeks).toHaveLength(12)
    for (const week of weeks) expect(week.querySelectorAll('li')).toHaveLength(7)
    expect(screen.getByLabelText('2026-03-29: 1.3K tokens').getAttribute('data-level')).toBe('4')
    expect(screen.getByLabelText('2026-03-28: 500 tokens').getAttribute('data-level')).toBe('2')
    expect(screen.getByLabelText('2026-01-05: no usage').getAttribute('data-level')).toBe('0')
  })

  it('AC-6, AC-7: shows overall cache hit, speed, and first-token time, and states each formula', () => {
    renderSection({ summary: busy, failed: false })
    const tiles = screen.getByRole('region', { name: en.efficiency })
    expect(within(tiles).getByText(en.cacheHit).closest('div')!.textContent).toBe('Cache hit25%')
    expect(within(tiles).getByText(en.outputSpeed).closest('div')!.textContent).toBe('Output speed300 tok/s')
    expect(within(tiles).getByText(en.ttft).closest('div')!.textContent).toBe('Time to first token1.8 s')

    fireEvent.focus(within(tiles).getByText(en.cacheHit))
    expect(screen.getByRole('tooltip').textContent).toBe(en.cacheHitFormula)
  })

  it('AC-6, AC-7: lists models with "—" where nothing was measured or reasoning was not reported', () => {
    renderSection({ summary: busy, failed: false })
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1).map(row =>
      Array.from(row.querySelectorAll('th, td'), cell => cell.textContent))
    expect(rows).toEqual([
      ['acme / fast-1', '1,234', '300', '0', '—', '100', '0', '12.3K', '25%', '20 tok/s', '420 ms'],
      ['acme / fast-1 Compaction', '1', '0', '0', '40', '0', '0', '900', '—', '—', '—'],
      ['Unknown model', '2', '0', '0', '—', '0', '0', '0', '—', '—', '—'],
    ])
  })

  it('says when no usage is recorded and while conversations are indexed or could not be read', () => {
    renderSection({ summary: summary({ index: { sessions: 3, pending: 2, failed: 1 } }), failed: false })
    expect(screen.getByRole('status').textContent).toBe('Indexing 2 conversations…')
    expect(screen.getByRole('note').textContent).toBe('1 conversation could not be read and is not counted.')
    expect(screen.getByText(en.noUsage).closest('[data-empty-state]')).not.toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    cleanup()

    renderSection({ summary: summary({ index: { sessions: 3, pending: 1, failed: 2 } }), failed: false })
    expect(screen.getByRole('status').textContent).toBe('Indexing 1 conversation…')
    expect(screen.getByRole('note').textContent).toBe('2 conversations could not be read and are not counted.')
  })

  it('AC-7: lays the page out with SettingsPage, its sections, cards, and an EmptyState', () => {
    renderSection({ summary: busy, failed: false })
    const page = document.querySelector('[data-settings-page]')!
    expect(within(page as HTMLElement).getByRole('heading', { level: 2 }).textContent).toBe(en.nav)
    expect(page.textContent).toContain(en.intro)
    expect(screen.getAllByRole('region').map(region => region.getAttribute('aria-labelledby') === null ? '' : document.getElementById(region.getAttribute('aria-labelledby')!)!.textContent))
      .toEqual([en.nav, en.overview, en.activity, en.efficiency, en.models])
    expect(document.querySelector('[data-settings-row="activity"]')).not.toBeNull()
    expect(document.querySelector('[data-settings-row="models"]')).not.toBeNull()
  })

  it('AC-21: offers 7, 30, and 84 days and All at the top right, 84 days selected, and asks for the chosen period', () => {
    const { setPeriod } = renderSection({ summary: busy, failed: false })
    const control = screen.getByRole('tablist', { name: en.periodLabel })
    expect(within(control).getAllByRole('tab').map(tab => tab.textContent)).toEqual(['7 days', '30 days', '84 days', 'All'])
    expect(within(control).getByRole('tab', { selected: true }).textContent).toBe('84 days')
    fireEvent.click(within(control).getByRole('tab', { name: '7 days' }))
    expect(setPeriod).toHaveBeenCalledWith('7d')
    const panel = screen.getByRole('tabpanel')
    expect(panel.getAttribute('aria-labelledby')).toBe(within(control).getByRole('tab', { selected: true }).id)
    expect(within(panel).getByRole('table')).toBeTruthy()
    cleanup()

    renderSection({ summary: busy, failed: false, period: 'all' })
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('All')
    expect(screen.getByText('All time').parentElement!.textContent).toBe('All time2.4M20 requests')
  })

  it('AC-21: spans the heatmap over one column per week, labels months, shows a five-level legend and a tooltip per day', () => {
    renderSection({ summary: busy, failed: false })
    const card = document.querySelector('[data-settings-row="activity"]') as HTMLElement
    expect((card.querySelector('[style]') as HTMLElement).style.getPropertyValue('--usage-weeks')).toBe('12')
    // The 84 days end 2026-03-29, so the columns start on 2026-01-05, 2026-02-02, and 2026-03-02.
    const months = Array.from(card.querySelector('[aria-hidden="true"]')!.children, label => label.textContent)
    expect(months).toHaveLength(12)
    expect(months.filter(label => label !== '')).toEqual(['Jan', 'Feb', 'Mar'])
    const legend = within(card).getByRole('img', { name: en.legendLabel })
    expect(Array.from(legend.querySelectorAll('[data-level]'), swatch => swatch.getAttribute('data-level'))).toEqual(['0', '1', '2', '3', '4'])
    expect(legend.textContent).toBe('LessMore')
    fireEvent.mouseEnter(screen.getByLabelText('2026-03-29: 1.3K tokens'))
    expect(screen.getByRole('tooltip').textContent).toBe('2026-03-29: 1.3K tokens')
  })

  it('AC-21: labels the first column only when the next month label is three columns away', () => {
    const t = translator(en) as Parameters<typeof monthLabels>[0]
    const week = (date: string) => [{ date, totalTokens: 0, level: 0 as const }]
    expect(monthLabels(t, [week('2026-01-26'), week('2026-02-02'), week('2026-02-09')])).toEqual(['', 'Feb', ''])
    expect(monthLabels(t, [week('2026-01-05'), week('2026-01-12'), week('2026-01-19'), week('2026-01-26'), week('2026-02-02')]))
      .toEqual(['Jan', '', '', '', 'Feb'])
    expect(monthLabels(t, [week('2026-05-04'), week('2026-05-11')])).toEqual(['May', ''])
  })

  it('AC-21, AC-24: shows each routed row\'s provider glyph and links it to the provider card only while the provider is configured', () => {
    const { openProvider } = renderSection({ summary: busy, failed: false, providers: new Set(['acme']) })
    const table = screen.getByRole('table')
    const glyphs = table.querySelectorAll('[data-provider-glyph]')
    expect(Array.from(glyphs, glyph => [glyph.getAttribute('data-provider-glyph'), glyph.getAttribute('data-letters')])).toEqual([['monogram', 'AC'], ['monogram', 'AC']])
    for (const glyph of glyphs) expect(glyph.querySelector('img, svg image, use')).toBeNull()
    const links = within(table).getAllByRole('button', { name: 'acme / fast-1' })
    expect(links).toHaveLength(2)
    fireEvent.mouseEnter(links[0]!)
    expect(screen.getByRole('tooltip').textContent).toBe('Open acme in Models')
    fireEvent.click(links[0]!)
    expect(openProvider).toHaveBeenCalledWith('acme')
    cleanup()

    renderSection({ summary: busy, failed: false })
    expect(within(screen.getByRole('table')).queryByRole('button')).toBeNull()
    expect(screen.getByRole('table').querySelectorAll('[data-provider-glyph]')).toHaveLength(2)
    cleanup()

    renderSection({ summary: summary({ models: [modelRow({ provider: '--' })] }), failed: false })
    expect(screen.getByRole('table').querySelector('[data-provider-glyph]')).not.toBeNull()
  })

  it('AC-10, AC-23: renders every visible string, accessible name, and tooltip from the zh dictionary', () => {
    renderSection({ summary: busy, failed: false }, zh)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('用量')
    expect(screen.getByRole('list', { name: '每日 token，最近 84 天' })).toBeTruthy()
    expect(screen.getByRole('tablist', { name: '时段' })).toBeTruthy()
    expect(screen.getByRole('img', { name: zh.legendLabel })).toBeTruthy()
    expect(screen.getByText('最近 84 天').parentElement!.textContent).toBe('最近 84 天2.4M20 次请求')
    expect(screen.getByLabelText('2026-03-29：1.3K token')).toBeTruthy()
    expect(screen.getByText('今天').parentElement!.textContent).toBe('今天1.3K1 次请求')
    expect(screen.getByRole('columnheader', { name: '缓存读取' })).toBeTruthy()
    expect(screen.getByText('未知模型')).toBeTruthy()
    const tiles = screen.getByRole('region', { name: '效率' })
    expect(within(tiles).getByText('首 token 时间').closest('div')!.textContent).toBe('首 token 时间1.8 秒')
    fireEvent.focus(within(tiles).getByText('输出速度'))
    expect(screen.getByRole('tooltip').textContent).toBe(zh.outputSpeedFormula)
    const body = document.body.textContent
    for (const key of Object.keys(en) as UsageSettingsLocaleKey[]) {
      if (en[key] !== zh[key] && !en[key].includes('{')) expect(body).not.toContain(en[key])
    }
  })

  it('AC-23: keeps the zh and en dictionaries on the same keys, each translated', () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  })
})
