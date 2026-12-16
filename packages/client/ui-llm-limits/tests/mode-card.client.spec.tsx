// @vitest-environment jsdom
/** The mode card follows the accepted Host mode, including refused, pending, and read-only writes. */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { bindSnapshotSelector } from '@squidharness/squid-client-test-runtime'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import type { ConfigForm, ConfigFormSnapshot } from '@squidharness/squid-client-ui-settings/client'
import type { LimitResumeMode } from '@squidharness/squid-llm-limit-resume/client'
import { ModeCard } from '../src/client/ModeCard.tsx'
import { ModePreference, type LimitResumeConfig } from '../src/client/mode-preference.ts'
import { en, zh } from '../src/client/locales.ts'

afterEach(cleanup)

function fill(template: string, params?: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params?.[name]))
}

function fixture(options: { writable?: boolean; status?: 'ready' | 'loading'; mode?: LimitResumeMode } = {}) {
  const formState = createSnapshotStore<ConfigFormSnapshot<LimitResumeConfig>>({
    status: options.status ?? 'ready',
    value: options.status === 'loading'
      ? undefined
      : { mode: options.mode ?? 'ask', codes: ['RATE_LIMIT'], maxDelayMs: 86_400_000, maxConsecutiveResumes: 3 },
    base: {}, user: {}, revision: 1, writable: options.writable ?? true, mode: 'host',
  })
  const set = vi.fn(async (_field: string, mode: unknown) => {
    formState.update((state) => { state.value = { ...state.value!, mode: mode as LimitResumeMode } })
    return true
  })
  const form: ConfigForm<LimitResumeConfig> = {
    getSnapshot: () => formState.getSnapshot(), subscribe: listener => formState.subscribe(listener),
    set, unset: vi.fn(), mutate: vi.fn(),
  }
  const preference = new ModePreference(form)
  const props = {
    useLimits: bindSnapshotSelector(formState), useMutation: bindSnapshotSelector(preference.state),
    setMode: (mode: LimitResumeMode) => preference.setMode(mode),
    t: (key: keyof typeof en, params?: Record<string, unknown>) => fill(en[key], params),
  } as ComponentProps<typeof ModeCard>
  return { props, set, preference }
}

const tab = (label: string) => screen.getByRole('tab', { name: label })

it('shows the accepted mode, and choosing Automatic saves it and explains the cap', async () => {
  const { props, set } = fixture()
  render(<ModeCard {...props} />)
  expect(tab(en['mode.ask']).getAttribute('aria-selected')).toBe('true')
  expect(screen.getByRole('tabpanel').textContent).toBe(en['modeHint.ask'])
  fireEvent.click(tab(en['mode.auto']))
  await waitFor(() => { expect(tab(en['mode.auto']).getAttribute('aria-selected')).toBe('true') })
  expect(set).toHaveBeenCalledExactlyOnceWith('mode', 'auto')
  expect(screen.getByRole('tabpanel').textContent).toBe(fill(en['modeHint.auto'], { count: 3 }))
  expect(screen.queryByRole('alert')).toBeNull()
})

it.each(['refused', 'rejected'] as const)('keeps the accepted mode and reports a %s write', async (failure) => {
  const { props, set } = fixture({ mode: 'off' })
  if (failure === 'refused') set.mockResolvedValue(false)
  else set.mockRejectedValue(new Error('Disconnected'))
  render(<ModeCard {...props} />)
  expect(screen.getByRole('tabpanel').textContent).toBe(en['modeHint.off'])
  fireEvent.click(tab(en['mode.ask']))
  expect((await screen.findByRole('alert')).textContent).toBe(en.saveFailed)
  expect(tab(en['mode.off']).getAttribute('aria-selected')).toBe('true')
})

it('locks the control until a pending write settles and ignores a second one', async () => {
  const { props, set, preference } = fixture()
  const pending = Promise.withResolvers<boolean>()
  set.mockReturnValue(pending.promise)
  render(<ModeCard {...props} />)
  fireEvent.click(tab(en['mode.off']))
  expect(tab(en['mode.auto']).hasAttribute('disabled')).toBe(true)
  await preference.setMode('auto')
  expect(set).toHaveBeenCalledTimes(1)
  pending.resolve(true)
  await waitFor(() => { expect(tab(en['mode.auto']).hasAttribute('disabled')).toBe(false) })
})

it('cannot edit read-only or loading settings, and shows the Host default meanwhile', () => {
  const { props, set } = fixture({ writable: false })
  const { unmount } = render(<ModeCard {...props} />)
  expect(tab(en['mode.auto']).hasAttribute('disabled')).toBe(true)
  fireEvent.click(tab(en['mode.auto']))
  expect(set).not.toHaveBeenCalled()
  unmount()
  const loading = fixture({ status: 'loading' })
  render(<ModeCard {...loading.props} />)
  expect(tab(en['mode.ask']).getAttribute('aria-selected')).toBe('true')
  expect(tab(en['mode.ask']).hasAttribute('disabled')).toBe(true)
})

it('shows the Chinese copy', () => {
  const { props } = fixture()
  const translated: Record<string, string> = zh
  render(<ModeCard {...props} t={(key, params) => fill(translated[key] ?? key, params)} />)
  expect(screen.getByText(zh.title)).toBeTruthy()
  expect(screen.getByRole('tablist', { name: zh.modeLabel })).toBeTruthy()
  expect(tab(zh['mode.auto'])).toBeTruthy()
})
