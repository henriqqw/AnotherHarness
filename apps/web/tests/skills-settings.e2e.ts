/**
 * The Skills settings section over the shipped Web profile: a folder source is
 * added and refreshed, the search narrows the catalog, the review lists every
 * file before the install, and the installed skill is disabled, viewed, and
 * removed from its ⋯ menu behind a confirmation and an undo toast (AC-10, with
 * AC-4, AC-6, and AC-7; spec client/0004 AC-10).
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import type {} from '@anotherharness/ah-skill-catalog'
import {
  captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { openSettings, saveFailureShot } from './support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/skills-settings/', import.meta.url))

const SOURCE_FILES: Readonly<Record<string, string>> = {
  'pdf-tools/SKILL.md': '---\nname: pdf-tools\ndescription: Fill PDF forms from structured data.\n---\n# PDF tools\n\nRun `scripts/fill.py` with the form path and a JSON file of field values.\n',
  'pdf-tools/scripts/fill.py': '#!/usr/bin/env python3\nprint("fill")\n',
  'release-notes/SKILL.md': '---\nname: release-notes\ndescription: Draft release notes from merged changes.\n---\nGroup the merged changes by area.\n',
  'broken/SKILL.md': 'No frontmatter here.\n',
}

describe.skipIf(webSnapshotMode() === 'record')('web e2e: Skills settings', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let sourceDir: string

  beforeAll(async () => {
    scaffold = await launchWebScaffold()
    sourceDir = join(scaffold.workspaceCwd, 'team-skills')
    for (const [path, text] of Object.entries(SOURCE_FILES)) {
      const target = join(sourceDir, ...path.split('/'))
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, text)
    }
    browser = await chromium.launch()
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'en-US' })
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  }, 120_000)

  afterAll(async () => {
    try {
      await browser?.close()
    } finally {
      await scaffold?.close()
    }
  })

  /** The folder as the UI prints it, with the separators of the platform that ran the test. */
  function sourceToken(): readonly [string, string] {
    return [sourceDir, '{{cwd}}/team-skills']
  }

  /** The UI's own rendering of a Host instant, so the golden can tokenize it. */
  async function shownTime(iso: string | undefined): Promise<readonly [string, string]> {
    expect(iso).toBeDefined()
    return [await page.evaluate(value => new Date(value).toLocaleString(), iso!), '{{time}}']
  }

  it('AC-10: adds and refreshes a folder, narrows the catalog by search, reviews, and installs', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-skills-settings-install'))
    await openSettings(page, 'en')
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    await settings.getByRole('button', { name: 'Skills', exact: true }).click()
    await settings.getByRole('heading', { name: 'Skills', exact: true }).waitFor()
    await settings.getByRole('tab', { name: 'Catalog', exact: true }).click()

    const form = settings.getByRole('form', { name: 'Add source' })
    await form.getByRole('tab', { name: 'Folder', exact: true }).click()
    await form.getByRole('textbox', { name: 'Absolute folder path' }).fill(sourceDir)
    await form.getByRole('button', { name: 'Add source', exact: true }).click()
    const card = settings.locator('[data-skill-source="team-skills"]')
    await card.getByText('Not refreshed', { exact: true }).waitFor()

    await card.getByRole('button', { name: 'Refresh', exact: true }).click()
    await card.locator('[data-skill-bundle="release-notes"]').waitFor()
    await card.locator('[data-skill-invalid="broken"]').getByText('SKILL.md has no frontmatter', { exact: true }).waitFor()

    await settings.getByRole('searchbox', { name: 'Search skills' }).fill('pdf')
    await card.locator('[data-skill-bundle="release-notes"]').waitFor({ state: 'detached' })
    const [source] = await scaffold.ctx.skillCatalog.sources()
    await compareOrRefreshGolden(join(EXPECTED, 'catalog.expected.md'), await captureStableAria(
      page, '[data-skill-source="team-skills"]', scaffold.workspaceCwd,
      { replacements: [sourceToken(), await shownTime(source?.refresh.refreshedAt)] },
    ), webSnapshotMode())

    await card.locator('[data-skill-bundle="pdf-tools"]').getByRole('button', { name: 'Install', exact: true }).click()
    const review = page.getByRole('dialog', { name: 'Review pdf-tools', exact: true })
    await review.locator('pre[data-skill-file="SKILL.md"]').waitFor()
    expect(await review.locator('pre[data-skill-file="SKILL.md"]').textContent()).toBe(SOURCE_FILES['pdf-tools/SKILL.md'])
    await compareOrRefreshGolden(join(EXPECTED, 'review.expected.md'),
      await captureStableAria(page, '[role="dialog"][aria-label="Review pdf-tools"]', scaffold.workspaceCwd), webSnapshotMode())
    expect(await scaffold.ctx.skillCatalog.installed()).toEqual([])

    await review.getByRole('button', { name: 'Install', exact: true }).click()
    await review.waitFor({ state: 'detached' })
    await card.locator('[data-skill-bundle="pdf-tools"]').getByText('Installed', { exact: true }).waitFor()
    await expect.poll(async () => (await scaffold.ctx.skills.list()).map(skill => skill.name)).toContain('pdf-tools')
    expect(tripwire.pageErrors).toEqual([])
  }, 90_000)

  it('AC-10: views, disables, and removes the installed skill behind a confirmation and an undo toast', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-skills-settings-installed'))
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    await settings.getByRole('tab', { name: 'Installed', exact: true }).click()
    const row = settings.locator('[data-installed-skill="pdf-tools"]')
    await row.waitFor()

    await row.getByRole('button', { name: 'View', exact: true }).click()
    const viewer = page.getByRole('dialog', { name: 'pdf-tools', exact: true })
    await viewer.locator('pre[data-skill-file="SKILL.md"]').waitFor()
    await compareOrRefreshGolden(join(EXPECTED, 'viewer.expected.md'),
      await captureStableAria(page, '[role="dialog"][aria-label="pdf-tools"]', scaffold.workspaceCwd, { replacements: [sourceToken()] }),
      webSnapshotMode())
    await viewer.getByRole('button', { name: 'Close', exact: true }).click()
    await viewer.waitFor({ state: 'detached' })

    // AC-6: disabling withdraws the skill from the registry; enabling returns it.
    await row.getByRole('switch', { name: 'Enable pdf-tools' }).click()
    await expect.poll(async () => (await scaffold.ctx.skills.list()).map(skill => skill.name)).not.toContain('pdf-tools')
    await row.getByRole('switch', { name: 'Enable pdf-tools' }).click()
    await expect.poll(async () => (await scaffold.ctx.skills.list()).map(skill => skill.name)).toContain('pdf-tools')

    // AC-7: cancel keeps the skill; confirm removes only the managed copy.
    // client/0004 AC-10: Remove sits in the ⋯ menu, and Undo writes nothing.
    const chooseRemove = async (): Promise<void> => {
      await row.getByRole('button', { name: 'More actions for pdf-tools', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Remove', exact: true }).click()
    }
    await chooseRemove()
    const confirm = page.getByRole('dialog', { name: 'Remove pdf-tools?', exact: true })
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
    await confirm.waitFor({ state: 'detached' })
    expect((await scaffold.ctx.skillCatalog.installed()).map(skill => skill.name)).toEqual(['pdf-tools'])
    await chooseRemove()
    await confirm.getByRole('button', { name: 'Remove', exact: true }).click()
    await row.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await row.waitFor()
    expect((await scaffold.ctx.skillCatalog.installed()).map(skill => skill.name)).toEqual(['pdf-tools'])
    await chooseRemove()
    await confirm.getByRole('button', { name: 'Remove', exact: true }).click()
    await settings.getByText('No skills are installed yet. Add a source in Catalog to find some.', { exact: true }).waitFor()
    // The write waits for the eight-second undo window.
    await expect.poll(async () => scaffold.ctx.skillCatalog.installed(), { timeout: 20_000 }).toEqual([])
    expect((await scaffold.ctx.skillCatalog.sources()).map(view => view.source.id)).toEqual(['team-skills'])
    expect(tripwire.pageErrors).toEqual([])
  }, 90_000)
})
