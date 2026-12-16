// @vitest-environment jsdom
/** "Use site icon" asks the Host only on its click and stores the answer in the profile (spec client/0004 AC-17). */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { RemoteError } from '@squidharness/squid-client-test-runtime'
import { en } from '../src/client/locales.ts'
import { mountSection, openaiCopy, PNG_ICON } from './models-page.client.tsx'

afterEach(cleanup)

/** Open the openai card's editor and its customized fold, where the icon row lives. */
function openIconRow(): void {
  fireEvent.click(screen.getByRole('button', { name: openaiCopy(en.editProvider) }))
  fireEvent.click(screen.getByText(en.customized))
}

function iconFailure(code: 'provider-icon/not-found' | 'provider-icon/unsupported' | 'provider-icon/too-large' | 'provider-icon/unreachable' | 'gateway/internal') {
  const details = code === 'provider-icon/too-large' ? { provider: 'openai', maxBytes: 65_536 } : code === 'gateway/internal' ? {} : { provider: 'openai' }
  return { ok: false as const, error: new RemoteError(code, 'icon refused', details) }
}

describe('site icon (spec client/0004 AC-17)', () => {
  it('AC-17 fetches the icon only on click and stores it on Apply', async () => {
    const { face, mutate } = await mountSection()
    openIconRow()
    expect(screen.getByText(en.siteIconHint)).toBeTruthy()
    expect(face.providerHealth.siteIcon).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: en.useSiteIcon }))
    await waitFor(() => { expect(document.querySelector(`img[src="${PNG_ICON}"]`)).not.toBeNull() })
    expect(face.providerHealth.siteIcon).toHaveBeenCalledExactlyOnceWith({ provider: 'openai' })
    fireEvent.click(screen.getByRole('button', { name: en.apply }))
    await waitFor(() => { expect(mutate).toHaveBeenCalledOnce() })
    expect(mutate.mock.calls[0]).toEqual(['llm-pi-ai', [{ op: 'set', path: ['providers', 'openai', 'icon'], value: PNG_ICON }], 0])
  })

  it('AC-17 removes a stored icon, returning to the bundled mark', async () => {
    const { mutate } = await mountSection()
    openIconRow()
    fireEvent.click(screen.getByRole('button', { name: en.useSiteIcon }))
    const remove = await screen.findByRole('button', { name: en.removeIcon })
    fireEvent.click(remove)
    expect(document.querySelector('img[data-provider-glyph="icon"]')).toBeNull()
    expect(screen.queryByRole('button', { name: en.removeIcon })).toBeNull()
    expect(mutate).not.toHaveBeenCalled()
  })

  it.each([
    ['provider-icon/not-found', en.siteIconNotFound],
    ['provider-icon/unsupported', en.siteIconUnsupported],
    ['provider-icon/too-large', en.siteIconTooLarge],
    ['provider-icon/unreachable', en.siteIconUnreachable],
    ['gateway/internal', en.siteIconFailed],
  ] as const)('AC-17 names a %s refusal and stores nothing', async (code, message) => {
    const { face, mutate } = await mountSection()
    face.providerHealth.siteIcon.mockResolvedValueOnce(iconFailure(code) as never)
    openIconRow()
    fireEvent.click(screen.getByRole('button', { name: en.useSiteIcon }))
    expect(await screen.findByText(message)).toBeTruthy()
    expect(screen.getByRole('button', { name: en.useSiteIcon })).toBeTruthy()
    expect(mutate).not.toHaveBeenCalled()
  })

  it('AC-17 offers no site icon on a provider without a live route', async () => {
    const { face } = await mountSection()
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    fireEvent.click(screen.getByRole('button', { name: 'anthropic' }))
    fireEvent.click(screen.getByText(en.customized))
    expect(screen.queryByRole('button', { name: en.useSiteIcon })).toBeNull()
    expect(face.providerHealth.siteIcon).not.toHaveBeenCalled()
  })
})
