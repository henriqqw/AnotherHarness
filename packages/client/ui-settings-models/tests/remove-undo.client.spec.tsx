// @vitest-environment jsdom
/** Remove hides the card behind an undo toast and writes once the window ends (spec client/0004 AC-10). */
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UNDO_HOLD_MS } from '@squidharness/squid-client-ui-primitives'
import { providerCopy } from '../src/client/ModelsSection.tsx'
import { en } from '../src/client/locales.ts'
import { mountSection, OPENAI_TARGET, openaiCopy, remoteFail, removeThroughMenu, wireNamespaces, remoteOk } from './models-page.client.tsx'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const ZOMBIE = { provider: 'zombie', displayName: 'zombie' }

function card(provider: string): Element | null {
  return document.querySelector(`[data-settings-row="provider:${provider}"]`)
}

/** Let the undo window end, then let the writes and the reload settle. */
async function endWindow(): Promise<void> {
  await act(async () => { vi.advanceTimersByTime(UNDO_HOLD_MS + 1000) })
  await act(async () => { await vi.runAllTimersAsync() })
}

describe('provider removal (spec client/0004 AC-10)', () => {
  it('AC-10 hides the card behind an undo toast, and Undo restores it without writing', async () => {
    const { mutate, unset } = await mountSection()
    vi.useFakeTimers()
    removeThroughMenu(OPENAI_TARGET)
    expect(card('openai')).toBeNull()
    expect(screen.getByText(openaiCopy(en.removedProvider))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.undo }))
    expect(card('openai')).not.toBeNull()
    await endWindow()
    expect(mutate).not.toHaveBeenCalled()
    expect(unset).not.toHaveBeenCalled()
  })

  it('AC-10 writes the managed key and the profile once the window ends', async () => {
    const { mutate, unset } = await mountSection()
    vi.useFakeTimers()
    removeThroughMenu(OPENAI_TARGET)
    await act(async () => { vi.advanceTimersByTime(UNDO_HOLD_MS - 1000) })
    expect(mutate).not.toHaveBeenCalled()
    await endWindow()
    expect(unset).toHaveBeenCalledExactlyOnceWith('OPENAI_API_KEY')
    expect(mutate).toHaveBeenCalledExactlyOnceWith('llm-pi-ai', [{ op: 'unset', path: ['providers', 'openai'] }], undefined)
  })

  it('AC-10 writes the earlier removal when another starts, and keeps a key the page does not manage', async () => {
    const { mutate, unset } = await mountSection()
    vi.useFakeTimers()
    removeThroughMenu(ZOMBIE)
    removeThroughMenu(OPENAI_TARGET)
    await act(async () => { await Promise.resolve() })
    expect(mutate).toHaveBeenCalledWith('llm-pi-ai', [{ op: 'unset', path: ['providers', 'zombie'] }], undefined)
    expect(unset).not.toHaveBeenCalled()
    expect(screen.getByText(openaiCopy(en.removedProvider))).toBeTruthy()
  })

  it('AC-10 reports a refused removal and shows the card again after the reload', async () => {
    const mutate = vi.fn()
      .mockResolvedValueOnce(remoteFail('the host refused', 'settings/rejected'))
      .mockResolvedValue(remoteOk(wireNamespaces()[2]!))
    await mountSection({ mutate })
    vi.useFakeTimers()
    removeThroughMenu(ZOMBIE)
    await endWindow()
    expect(screen.getByRole('alert').textContent).toBe(`${providerCopy(en.removeFailed, ZOMBIE)}: the host refused`)
    expect(card('zombie')).not.toBeNull()
  })
})
