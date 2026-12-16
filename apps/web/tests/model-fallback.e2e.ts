// Web e2e scenario: the model-fallback-switch recording, seeded cold through
// the persistence seam, renders its switch as one model-fallback row and
// names the active fallback in the composer chip.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import {
  assertFixtureInventory, compareOrRefreshGolden, fixtureUserPrompts,
  launchWebScaffold, seedSession, selectedSessionFixture, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { expandOwningTurnProcess, newEnglishPage, saveFailureShot } from './support.ts'

const FIXTURE = fileURLToPath(new URL('../../../snapshots/session/model-fallback-switch/session.v4.jsonl', import.meta.url))
const SNAPSHOT_DIR = fileURLToPath(new URL('../../../snapshots/web/model-fallback', import.meta.url))
const UI_EXPECTED = fileURLToPath(new URL('../../../snapshots/web/model-fallback/ui.expected.md', import.meta.url))
const MODE = webSnapshotMode()
const SEED_ID = 'model-fallback-web-e2e'
const PROMPT = 'Reply with the single word DONE.'

describe.skipIf(MODE === 'record')('web e2e: model fallback row and chip', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    const fixture = await readFile(await selectedSessionFixture(FIXTURE), 'utf8')
    expect(fixtureUserPrompts(fixture)).toEqual([PROMPT])
    scaffold = await launchWebScaffold({})
    await seedSession(scaffold, fixture, SEED_ID)
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })

    const groupRow = page.locator('[role="treeitem"]').first()
    await groupRow.waitFor({ timeout: 15_000 })
    await groupRow.click()
    const sessionRow = page.locator('[role="treeitem"]').nth(1)
    await sessionRow.waitFor({ timeout: 10_000 })
    await sessionRow.click()
    await expandOwningTurnProcess(page, page.locator('[data-fallback-phase]'))
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('AC-2 shows the switch row with its failure and the active fallback chip', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-model-fallback'))
    const row = page.locator('[data-fallback-phase]')
    await row.waitFor({ timeout: 15_000 })
    expect(await row.count()).toBe(1)
    expect(await row.getAttribute('data-fallback-phase')).toBe('switched')
    await page.getByText('DONE', { exact: true }).waitFor({ timeout: 15_000 })
    const chip = page.locator('[data-composer-stat="model-fallback"]')
    await chip.waitFor({ timeout: 15_000 })
    expect(await chip.count()).toBe(1)
    // The cooldown end is a wall-clock time in the browser's zone.
    const snapshot = [await row.ariaSnapshot(), await chip.ariaSnapshot()].join('\n')
      .replace(/\b\d{2}:\d{2}\b/gu, '{{time}}')
    await compareOrRefreshGolden(UI_EXPECTED, snapshot, MODE)
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 60_000)

  it('keeps its snapshot inventory closed', async () => {
    await assertFixtureInventory(SNAPSHOT_DIR, ['ui.expected.md'])
  })
})
