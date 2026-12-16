// Web e2e scenario: the resume button on a rate-limit failure row schedules a
// resume through the Host, the row shows it with Cancel, and Cancel removes the
// task. The authored Session is anchored to the seeding time and the provider
// asked for six hours, so the resume never delivers during the test.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import type {} from '@squidharness/squid-schedule'
import type { SessionEvent } from '@squidharness/squid-session'
import {
  assertFixtureInventory, compareOrRefreshGolden, fixtureUserPrompts,
  launchWebScaffold, seedSession, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('../../../snapshots/web/limit-resume', import.meta.url))
const FIXTURE = join(SNAPSHOT_DIR, 'session.v4.jsonl')
const UI_EXPECTED = join(SNAPSHOT_DIR, 'ui.expected.md')
const MODE = webSnapshotMode()
const SEED_ID = 'limit-resume-web-e2e'
const PROMPT = 'Continue the release checklist.'
const RESUME_TITLE = 'Resume after provider limit'

/**
 * Replace the wall-clock reset time, which follows the seeding time, with a
 * token: a time to the minute, with the date when it falls on another day.
 * @param text - ARIA snapshot of the failure row.
 * @returns the snapshot with every reset time replaced.
 */
function withTimeToken(text: string): string {
  return text.replace(/(?:[A-Z][a-z]{2} \d{1,2}, )?\d{1,2}:\d{2}\s[AP]M/gu, '{{time}}')
}

describe.skipIf(MODE === 'record')('web e2e: schedule and cancel a resume from the failure row', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  const limitEvents: SessionEvent[] = []

  beforeAll(async () => {
    const fixture = await readFile(FIXTURE, 'utf8')
    expect(fixtureUserPrompts(fixture)).toEqual([PROMPT])
    scaffold = await launchWebScaffold({})
    scaffold.ctx.on('session/event', (_session, event: SessionEvent) => {
      if (event.type.startsWith('llm/limit-resume-')) limitEvents.push(event)
    })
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
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('AC-8 AC-11: a click schedules and logs the resume, and Cancel deletes its task and logs why', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-limit-resume'))
    const failure = page.getByRole('status').filter({ hasText: 'This turn failed' })
    await failure.waitFor({ timeout: 15_000 })
    const resume = failure.getByRole('button', { name: /^Resume at / })
    await resume.waitFor({ timeout: 15_000 })
    const time = (await resume.textContent() ?? '').replace(/^Resume at /u, '')
    expect(await scaffold.ctx.schedule.catalog()).toEqual([])

    await resume.click()
    await failure.getByText(`Resume scheduled for ${time}`, { exact: true }).waitFor({ timeout: 15_000 })
    const cancel = failure.getByRole('button', { name: 'Cancel' })
    await cancel.waitFor()
    expect(await resume.count()).toBe(0)
    const tasks = await scaffold.ctx.schedule.catalog()
    expect(tasks.map(task => ({ title: task.title, status: task.status }))).toEqual([{ title: RESUME_TITLE, status: 'active' }])
    expect(limitEvents.map(event => ({ type: event.type, data: event.data }))).toMatchObject([
      { type: 'llm/limit-resume-scheduled', data: { turn: 1, trigger: 'ask', scheduleId: tasks[0]?.id } },
    ])
    await compareOrRefreshGolden(UI_EXPECTED, withTimeToken(await failure.ariaSnapshot()), MODE)

    await cancel.click()
    await resume.waitFor({ timeout: 15_000 })
    expect(await failure.getByText(/^Resume scheduled for /u).count()).toBe(0)
    await expect.poll(() => scaffold.ctx.schedule.catalog()).toEqual([])
    expect(limitEvents.map(event => ({ type: event.type, data: event.data }))).toMatchObject([
      { type: 'llm/limit-resume-scheduled' },
      { type: 'llm/limit-resume-cancelled', data: { reason: 'user-cancel' } },
    ])
    const [scheduledId, cancelledId] = limitEvents.map(event => ('resumeId' in event.data ? event.data.resumeId : undefined))
    expect(scheduledId).toEqual(expect.any(String))
    expect(cancelledId).toBe(scheduledId)
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 60_000)

  it('keeps its snapshot inventory closed', async () => {
    await assertFixtureInventory(SNAPSHOT_DIR, ['session.v4.jsonl', 'ui.expected.md'])
  })
})
