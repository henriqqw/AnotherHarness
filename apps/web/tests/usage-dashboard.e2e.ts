// Web e2e scenario: Settings → Usage aggregates local Session logs (spec
// session/0002). Generated cold seeds, not recordings, because no line of
// them is model output: a parent Session with a failed attempt that was
// retried and a standalone compaction summary, a fork of that parent made
// through the real `session.fork` API, and a Session on another model without
// cache buckets one local day earlier. The browser clock and time zone are
// pinned; the section must count the fork's inherited usage once, in the
// parent, and every browser request must stay on the local origin.
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { createSystemMessage } from '@anotherharness/ah-llm'
import { SESSION_FORMAT_VERSION } from '@anotherharness/ah-session'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden,
  launchWebScaffold, seedSession, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { newEnglishPage, openSettings, pinBrowserClock, saveFailureShot, WEB_FIXTURE_TIME } from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('./expected/usage-dashboard', import.meta.url))
const UI_EXPECTED = fileURLToPath(new URL('./expected/usage-dashboard/ui.expected.md', import.meta.url))
const MODE = webSnapshotMode()
const PARENT_ID = 'usage-dashboard-parent-web-e2e'
const OTHER_ID = 'usage-dashboard-other-web-e2e'
const HOUR = 3_600_000
/** The Usage page: the Settings page whose title is "Usage". */
const USAGE_PAGE = '[data-settings-page]:has(h2:text-is("Usage"))'

type Line = Record<string, unknown>

/**
 * Serialize one seed: the header, then events with consecutive seqs.
 * @param createdAt - header creation time.
 * @param events - events with their times; seqs are assigned in order.
 * @returns session.jsonl text for {@link seedSession}.
 */
function seed(createdAt: number, events: readonly Line[]): string {
  const header = {
    type: 'session', version: SESSION_FORMAT_VERSION, id: '{{sessionId}}',
    createdAt, cwd: '{{cwd}}/workspace', isSeeded: false, delegationDepth: 0,
  }
  return `${[header, ...events.map((event, seq) => ({ ...event, seq }))].map(line => JSON.stringify(line)).join('\n')}\n`
}

function usage(inputTokens: number, outputTokens: number, cache: { cacheReadTokens?: number; cacheWriteTokens?: number } = {}): Line {
  const totalTokens = inputTokens + outputTokens + (cache.cacheReadTokens ?? 0) + (cache.cacheWriteTokens ?? 0)
  return { inputTokens, outputTokens, totalTokens, ...cache }
}

function userMessage(time: number, id: string, text: string): Line {
  return {
    type: 'user/message', time, surfaceOp: 'append',
    data: { id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } },
  }
}

function assistantMessage(
  time: number, turn: number, id: string, text: string, route: { provider: string; model: string }, sample: Line,
): Line {
  return {
    type: 'assistant/message', time, surfaceOp: 'append',
    data: {
      stream: [], turn, step: 1, usage: sample,
      message: { id, role: 'assistant', content: [{ type: 'text', text }], source: { kind: 'model', ...route } },
    },
  }
}

const LARGE = { provider: 'snapshot', model: 'usage-large' }
const SMALL = { provider: 'other', model: 'usage-small' }

/**
 * The parent: turn 1 fails once (40 tokens) and succeeds on retry (190
 * tokens with cache buckets); a standalone compaction summarizes it (330
 * tokens on the summarizer); turn 2 answers once more (55 tokens).
 * @param at - time of the parent's first event.
 * @returns session.jsonl text.
 */
function parentSeed(at: number): string {
  return seed(at, [
    { type: 'turn/start', time: at, data: { turn: 1 } },
    { type: 'step/start', time: at + 1, data: { turn: 1, step: 1 } },
    { type: 'system/message', time: at + 2, data: { turn: 1, step: 1, message: createSystemMessage('') }, surfaceOp: 'append' },
    userMessage(at + 3, '00000000-0000-4000-9000-000000000001', 'count my usage'),
    { type: 'request/header', time: at + 4, data: { header: { config: LARGE }, reason: 'initial' } },
    {
      type: 'assistant/attempt', time: at + 5,
      data: { turn: 1, step: 1, stream: [{ type: 'chunk', time: at + 5, chunk: { type: 'usage', usage: usage(40, 0) } }] },
    },
    {
      type: 'llm/retry', time: at + 6,
      data: {
        retryId: 'usage-retry-1', turn: 1, step: 1, provider: LARGE.provider, mode: 'normal', policyKey: 'usage-dashboard',
        retry: 1, maxRetries: 2, delayMs: 1, failure: { message: 'model returned a completed response with no content', code: 'EMPTY_RESPONSE' },
      },
    },
    { type: 'llm/retry-started', time: at + 7, data: { retryId: 'usage-retry-1', turn: 1, step: 1, retry: 1 } },
    assistantMessage(at + 8, 1, '00000000-0000-4000-8000-000000000001', 'counted', LARGE, usage(100, 20, { cacheReadTokens: 60, cacheWriteTokens: 10 })),
    { type: 'step/end', time: at + 9, data: { turn: 1, step: 1 } },
    { type: 'turn/end', time: at + 10, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'compaction/start', time: at + 11, data: { compactionId: 'usage-compaction', turn: null } },
    {
      type: 'compaction/summary', time: at + 12,
      data: {
        compactionId: 'usage-compaction', summary: [{ type: 'text', text: 'Earlier usage was summarized.' }],
        shadowedRange: { start: 3, end: 3 }, shadowedSeqs: [3], shadowedTokenCount: 1,
        provider: LARGE.provider, model: 'usage-summarizer', usage: usage(300, 30),
      },
    },
    {
      type: 'user/message', time: at + 13, sourceEventSeqs: [3], surfaceOp: { op: 'replace', startSeq: 3, endSeq: 3 },
      data: {
        id: '00000000-0000-4000-9000-000000000002', role: 'user',
        content: [{ type: 'text', text: 'Earlier usage was summarized.' }],
        source: { kind: 'compact-checkpoint', compactionId: 'usage-compaction' },
      },
    },
    { type: 'compaction/end', time: at + 14, data: { compactionId: 'usage-compaction', turn: null } },
    { type: 'turn/start', time: at + 15, data: { turn: 2 } },
    { type: 'step/start', time: at + 16, data: { turn: 2, step: 1 } },
    userMessage(at + 17, '00000000-0000-4000-9000-000000000003', 'and once more'),
    assistantMessage(at + 18, 2, '00000000-0000-4000-8000-000000000002', 'counted again', LARGE, usage(50, 5)),
    { type: 'step/end', time: at + 19, data: { turn: 2, step: 1 } },
    { type: 'turn/end', time: at + 20, data: { turn: 2, reason: { kind: 'completed' } } },
  ])
}

/**
 * Another model, one local day earlier, reporting no cache buckets (77 tokens).
 * @param at - time of the first event.
 * @returns session.jsonl text.
 */
function otherSeed(at: number): string {
  return seed(at, [
    { type: 'turn/start', time: at, data: { turn: 1 } },
    { type: 'step/start', time: at + 1, data: { turn: 1, step: 1 } },
    { type: 'system/message', time: at + 2, data: { turn: 1, step: 1, message: createSystemMessage('') }, surfaceOp: 'append' },
    userMessage(at + 3, '00000000-0000-4000-9000-000000000011', 'a smaller question'),
    assistantMessage(at + 4, 1, '00000000-0000-4000-8000-000000000011', 'a smaller answer', SMALL, usage(70, 7)),
    { type: 'step/end', time: at + 5, data: { turn: 1, step: 1 } },
    { type: 'turn/end', time: at + 6, data: { turn: 1, reason: { kind: 'completed' } } },
  ])
}

/** Last seq of the parent seed (its closing turn/end): the fork copies the whole log. */
const PARENT_LAST_SEQ = parentSeed(0).trimEnd().split('\n').length - 2

describe('web e2e: Settings → Usage aggregates local Sessions', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let unpinClock: () => void = () => {}
  const offOrigin: string[] = []

  beforeAll(async () => {
    if (MODE === 'record') throw new Error('usage-dashboard is a keyless assembled snapshot')
    scaffold = await launchWebScaffold({})
    // 12:00 local on 2026-01-15 in Asia/Shanghai: the parent ran two hours
    // earlier today, the other Session a day before.
    await seedSession(scaffold, parentSeed(WEB_FIXTURE_TIME - 2 * HOUR), PARENT_ID, undefined, { createdAt: WEB_FIXTURE_TIME - 2 * HOUR })
    await seedSession(scaffold, otherSeed(WEB_FIXTURE_TIME - 26 * HOUR), OTHER_ID, undefined, { createdAt: WEB_FIXTURE_TIME - 26 * HOUR })
    const forked = await scaffold.hostFetch('/api/session/fork', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'client-request', rpcId: 'usage-dashboard-fork', method: 'session/fork',
        payload: { args: { request: { sessionId: PARENT_ID, atSeq: PARENT_LAST_SEQ } } },
      }),
    })
    const body = await forked.json() as { result: { ok: boolean } }
    if (!body.result.ok) throw new Error('session.fork rejected the usage parent')
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    const origin = new URL(scaffold.baseUrl).origin
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.protocol !== 'data:' && url.protocol !== 'blob:' && url.origin !== origin) offOrigin.push(url.origin)
    })
    unpinClock = await pinBrowserClock(page)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
  }, 120_000)

  afterAll(async () => {
    unpinClock()
    await browser?.close()
    await scaffold?.close()
  })

  it('opens Usage after Agent presets and counts the fork prefix once, in the parent', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-usage-dashboard'))
    await openSettings(page, 'en')
    const usageNav = page.getByRole('button', { name: 'Usage', exact: true })
    await usageNav.waitFor({ timeout: 15_000 })
    await usageNav.click()
    const section = page.locator(USAGE_PAGE)
    await expect.poll(() => section.getByText('Indexing', { exact: false }).count(), { timeout: 20_000 }).toBe(0)
    await expect.poll(() => section.locator('dt:text-is("Today") + dd').textContent(), { timeout: 20_000 }).toBe('615')
    expect(await section.locator('dt:text-is("This week") + dd').textContent()).toBe('692')
    expect(await section.locator('dt:text-is("Current streak") + dd').textContent()).toBe('2 days')
    // Leave out the aria-hidden provider glyph's monogram letters.
    const rows = await section.locator('tbody tr').evaluateAll(trs => trs.map((tr) => {
      const cell = tr.querySelector('th')?.cloneNode(true) as Element | undefined
      for (const glyph of cell?.querySelectorAll('[data-provider-glyph]') ?? []) glyph.remove()
      return cell?.textContent
    }))
    expect(rows).toEqual(['snapshot / usage-summarizer Compaction', 'snapshot / usage-large', 'other / usage-small'])
    expect(await section.locator('dt:text-is("Last 84 days") + dd').textContent()).toBe('692')
    // client/0004 AC-21: the period control refetches the period totals and model rows.
    await section.getByRole('tab', { name: '7 days', exact: true }).click()
    await expect.poll(() => section.locator('dt:text-is("Last 7 days") + dd').textContent(), { timeout: 20_000 }).toBe('692')
    await section.getByRole('tab', { name: '84 days', exact: true }).click()
    await expect.poll(() => section.locator('dt:text-is("Last 84 days") + dd').count(), { timeout: 20_000 }).toBe(1)
  }, 60_000)

  it('matches the usage aria golden', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-usage-dashboard-aria'))
    const snapshot = await captureStableAria(page, USAGE_PAGE, scaffold.workspaceCwd)
    await compareOrRefreshGolden(UI_EXPECTED, snapshot, MODE)
  })

  it('kept every browser request on the local origin and stayed clean', async () => {
    expect(offOrigin).toEqual([])
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
    await assertFixtureInventory(SNAPSHOT_DIR, ['ui.expected.md'])
  })
})
