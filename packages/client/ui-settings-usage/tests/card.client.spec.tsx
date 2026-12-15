// @vitest-environment jsdom
/** The Usage section as Settings renders it (session/0002 AC-4, AC-6, AC-7, AC-10). */

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector } from '@anotherharness/ah-client-test-runtime'
import { createSnapshotStore } from '@anotherharness/ah-client-store'
import { UsageSection, type UsageSectionProps } from '../src/client/UsageSection.tsx'
import type { UsageSectionState } from '../src/client/usage-controller.ts'
import { en, zh, type UsageSettingsLocaleKey } from '../src/client/locales.ts'
import { heatmap, modelRow, summary, totals } from './summary-fixture.client.ts'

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

function renderSection(state: UsageSectionState, dictionary: Dictionary = en) {
  const store = createSnapshotStore<UsageSectionState>(state)
  const load = vi.fn()
  const props = { t: translator(dictionary), load, useUsageSection: bindSnapshotSelector(store) } as unknown as UsageSectionProps
  render(<UsageSection {...props} />)
  return { load, store }
}

const busy = summary({
  today: totals({ totalTokens: 1_250, requests: 1 }),
  week: totals({ totalTokens: 2_400_000, requests: 12 }),
  allTime: totals({
    inputTokens: 300, cacheReadTokens: 100, cacheWriteTokens: 600, totalTokens: 2_400_000,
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
    modelRow({ provider: undefined, model: undefined, requests: 2 }),
  ],
})

describe('UsageSection', () => {
  it('loads when it opens and says it is loading until the first summary', () => {
    const { load } = renderSection({ summary: null, failed: false })
    expect(load).toHaveBeenCalledOnce()
    expect(screen.getByRole('status').textContent).toBe(en.loading)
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
    const tiles = screen.getByRole('heading', { name: en.efficiency }).parentElement!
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
      ['acme / fast-1Compaction', '1', '0', '0', '40', '0', '0', '900', '—', '—', '—'],
      ['Unknown model', '2', '0', '0', '—', '0', '0', '0', '—', '—', '—'],
    ])
  })

  it('says when no usage is recorded and while conversations are indexed or could not be read', () => {
    renderSection({ summary: summary({ index: { sessions: 3, pending: 2, failed: 1 } }), failed: false })
    expect(screen.getByRole('status').textContent).toBe('Indexing 2 conversations…')
    expect(screen.getByRole('note').textContent).toBe('1 conversation could not be read and is not counted.')
    expect(screen.getByText(en.noUsage)).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    cleanup()

    renderSection({ summary: summary({ index: { sessions: 3, pending: 1, failed: 2 } }), failed: false })
    expect(screen.getByRole('status').textContent).toBe('Indexing 1 conversation…')
    expect(screen.getByRole('note').textContent).toBe('2 conversations could not be read and are not counted.')
  })

  it('AC-10: renders every visible string, accessible name, and tooltip from the zh dictionary', () => {
    renderSection({ summary: busy, failed: false }, zh)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('用量')
    expect(screen.getByRole('list', { name: '每日 token，最近 84 天' })).toBeTruthy()
    expect(screen.getByLabelText('2026-03-29：1.3K token')).toBeTruthy()
    expect(screen.getByText('今天').parentElement!.textContent).toBe('今天1.3K1 次请求')
    expect(screen.getByRole('columnheader', { name: '缓存读取' })).toBeTruthy()
    expect(screen.getByText('未知模型')).toBeTruthy()
    const tiles = screen.getByRole('heading', { name: '效率' }).parentElement!
    expect(within(tiles).getByText('首 token 时间').closest('div')!.textContent).toBe('首 token 时间1.8 秒')
    fireEvent.focus(within(tiles).getByText('输出速度'))
    expect(screen.getByRole('tooltip').textContent).toBe(zh.outputSpeedFormula)
    const body = document.body.textContent
    for (const key of Object.keys(en) as UsageSettingsLocaleKey[]) {
      if (en[key] !== zh[key] && !en[key].includes('{')) expect(body).not.toContain(en[key])
    }
  })

  it('keeps the zh and en dictionaries on the same keys', () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  })
})
