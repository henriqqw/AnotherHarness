// Web e2e scenario: a turn that ended on a provider rate limit shows the
// localized copy, the reset time the provider reported, and the resume button
// of the shipped composition, from an authored Session and without any model call.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import {
  assertFixtureInventory, compareOrRefreshGolden, fixtureUserPrompts,
  launchWebScaffold, seedSession, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { newEnglishPage, saveFailureShot, WEB_FIXTURE_TIME } from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('../../../snapshots/web/rate-limit-reset', import.meta.url))
const FIXTURE = join(SNAPSHOT_DIR, 'session.v4.jsonl')
const UI_EXPECTED = join(SNAPSHOT_DIR, 'ui.expected.md')
const MODE = webSnapshotMode()
const SEED_ID = 'rate-limit-reset-web-e2e'
const PROMPT = 'Summarize the failing build log.'

describe.skipIf(MODE === 'record')('web e2e: rate-limit failure row with its reset time', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    const fixture = await readFile(FIXTURE, 'utf8')
    expect(fixtureUserPrompts(fixture)).toEqual([PROMPT])
    scaffold = await launchWebScaffold({})
    await seedSession(scaffold, fixture, SEED_ID, undefined, { createdAt: WEB_FIXTURE_TIME })
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    await page.clock.setFixedTime(WEB_FIXTURE_TIME)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })

    const groupRow = page.locator('[role="treeitem"]').first()
    await groupRow.waitFor({ timeout: 15_000 })
    await groupRow.click()
    const sessionRow = page.locator('[role="treeitem"]').nth(1)
    await sessionRow.waitFor({ timeout: 10_000 })
    await sessionRow.click()
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('AC-1: shows the rate-limit copy, the reset time, and the resume button', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-rate-limit-reset'))
    const failure = page.getByRole('status').filter({ hasText: 'This turn failed' })
    await failure.waitFor({ timeout: 15_000 })
    // The turn ended at 12:00 in the page's Asia/Shanghai zone and the provider
    // asked for 90 minutes. ICU may put a narrow no-break space before PM.
    await expect.poll(() => failure.textContent()).toMatch(/Provider rate limit reached\. Resets at 1:30\sPM\./u)
    await failure.getByRole('button', { name: /^Resume at 1:30\sPM$/u }).waitFor({ timeout: 15_000 })
    await compareOrRefreshGolden(UI_EXPECTED, await failure.ariaSnapshot(), MODE)
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 60_000)

  it('keeps its snapshot inventory closed', async () => {
    await assertFixtureInventory(SNAPSHOT_DIR, ['session.v4.jsonl', 'ui.expected.md'])
  })
})
