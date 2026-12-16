// @vitest-environment jsdom
/** AC-4: the review an install waits on, from the Catalog tab's Install to the confirmation. */
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { fileSizeText } from '@squidharness/squid-client-ui-primitives'
import { en } from '../src/client/locales.ts'
import { bundle, renderSection, reviewOf, sid, SKILL_TEXT, skillFile, sourceView } from './fixtures.client.tsx'

afterEach(() => { cleanup() })

function dialog(): HTMLElement {
  return screen.getByRole('dialog', { name: 'Review pdf-tools' })
}

describe('skill install review', () => {
  it('AC-4: Install and Update on a catalog bundle open its review and install nothing', () => {
    const { actions } = renderSection({
      sources: [sourceView('team', { bundles: [bundle('pdf-tools'), bundle('zip', { state: 'update' })] })],
    })
    fireEvent.click(screen.getByRole('tab', { name: en.tabCatalog }))

    fireEvent.click(within(document.querySelector<HTMLElement>('[data-skill-bundle="pdf-tools"]')!).getByRole('button', { name: en.install }))
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-skill-bundle="zip"]')!).getByRole('button', { name: en.update }))

    expect(actions.openReview.mock.calls).toEqual([[sid('team'), 'pdf-tools'], [sid('team'), 'zip']])
    expect(actions.confirmInstall).not.toHaveBeenCalled()
  })

  it('AC-4: the review lists every file with its size and SHA-256, flags scripts, and shows the commit', () => {
    const review = reviewOf()
    renderSection({
      review: { sourceId: sid('team'), name: 'pdf-tools', review, file: skillFile(), installing: false, changed: false, error: null },
    })

    expect(within(dialog()).getByText('From team at commit c0ffee123456. Nothing is installed until you confirm.')).toBeTruthy()
    for (const file of review.files) {
      const row = document.querySelector<HTMLElement>(`[data-skill-file-row="${file.path}"]`)!
      expect(within(row).getByText(file.path)).toBeTruthy()
      expect(within(row).getByText(fileSizeText(file.bytes))).toBeTruthy()
      expect(within(row).getByText(file.sha256)).toBeTruthy()
      expect(within(row).queryByText(en.script) !== null).toBe(file.script)
      expect(within(row).queryByText(en.binary) !== null).toBe(file.binary)
    }
  })

  it('AC-4: SKILL.md and every other file read as source text, never as rendered markup', () => {
    const { actions } = renderSection({
      review: { sourceId: sid('team'), name: 'pdf-tools', review: reviewOf(), file: skillFile(), installing: false, changed: false, error: null },
    })

    const code = dialog().querySelector('pre[data-skill-file="SKILL.md"]')!
    expect(code.textContent).toBe(SKILL_TEXT)
    expect(code.querySelector('b, h1, a')).toBeNull()
    expect(within(dialog()).getByRole('button', { name: /^SKILL\.md/ }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(within(dialog()).getByRole('button', { name: /^scripts\/fill\.py/ }))
    expect(actions.openReviewFile).toHaveBeenCalledWith('scripts/fill.py')
  })

  it('AC-4: a binary file has no text view', () => {
    const { text: _text, ...binary } = skillFile({ path: 'assets/logo.png', binary: true })
    renderSection({
      review: {
        sourceId: sid('team'), name: 'pdf-tools', review: reviewOf(), installing: false, changed: false, error: null,
        file: binary,
      },
    })

    expect(within(dialog()).getByText(en.binaryFile)).toBeTruthy()
    expect(dialog().querySelector('pre')).toBeNull()
  })

  it('AC-4: nothing installs until the user confirms, and Cancel closes the review', () => {
    const { actions } = renderSection({
      review: { sourceId: sid('team'), name: 'pdf-tools', review: reviewOf(), file: skillFile(), installing: false, changed: false, error: null },
    })
    expect(actions.confirmInstall).not.toHaveBeenCalled()

    fireEvent.click(within(dialog()).getByRole('button', { name: en.install }))
    expect(actions.confirmInstall).toHaveBeenCalledOnce()

    fireEvent.click(within(dialog()).getByRole('button', { name: en.cancel }))
    expect(actions.closeReview).toHaveBeenCalledOnce()
  })

  it('AC-4: confirming waits for the review to load and is disabled while installing', () => {
    const { store } = renderSection({
      review: { sourceId: sid('dir'), name: 'pdf-tools', review: null, file: null, installing: false, changed: false, error: null },
    })
    expect(within(dialog()).getByText(en.loading)).toBeTruthy()
    expect(within(dialog()).getByRole<HTMLButtonElement>('button', { name: en.install }).disabled).toBe(true)

    act(() => {
      const { commit: _commit, ...uncommitted } = reviewOf()
      store.set({
        ...store.getSnapshot(),
        review: { sourceId: sid('dir'), name: 'pdf-tools', review: uncommitted, file: null, installing: true, changed: false, error: null },
      })
    })

    expect(within(dialog()).getByText('From dir. Nothing is installed until you confirm.')).toBeTruthy()
    expect(within(dialog()).getByRole<HTMLButtonElement>('button', { name: en.installing }).disabled).toBe(true)
    expect(dialog().querySelector('pre')).toBeNull()
  })

  it('AC-4: a bundle that changed after its review reopens the review with a warning', () => {
    renderSection({
      review: { sourceId: sid('team'), name: 'pdf-tools', review: reviewOf(), file: skillFile(), installing: false, changed: true, error: null },
    })

    expect(within(dialog()).getByRole('alert').textContent).toBe(en['error.changed-since-review'])
    expect(within(dialog()).getByRole<HTMLButtonElement>('button', { name: en.install }).disabled).toBe(false)
  })

  it('AC-4: a refused install or preview shows why', () => {
    renderSection({
      review: {
        sourceId: sid('team'), name: 'pdf-tools', review: null, file: null, installing: false, changed: false,
        error: { code: 'skill-catalog/invalid-bundle', message: 'refused', details: { sourceId: 'team', name: 'pdf-tools', reasons: ['symbolic-link', 'too-large'] } },
      },
    })

    expect(within(dialog()).getByRole('alert').textContent).toBe(`${en['bundle.symbolic-link']}, ${en['bundle.too-large']}`)
  })
})
