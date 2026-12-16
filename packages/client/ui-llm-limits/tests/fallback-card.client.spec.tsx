// @vitest-environment jsdom
/** The collapsed "Fallback for other models" card edits the global chain and its advanced fields through the `llm-fallback` form. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { bindSnapshotSelector } from '@anotherharness/ah-client-test-runtime'
import { createSnapshotStore } from '@anotherharness/ah-client-store'
import type { ModelCatalog } from '@anotherharness/ah-api-session-controller/types'
import type { ConfigForm, ConfigFormSnapshot } from '@anotherharness/ah-client-ui-settings/client'
import type { FallbackRoute } from '@anotherharness/ah-llm-fallback/types'
import { FallbackCard } from '../src/client/FallbackCard.tsx'
import { ChainPreference, type FallbackConfig, type FallbackOption } from '../src/client/fallback-chain.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const CATALOG: ModelCatalog = {
  default: { provider: 'p', model: 'pm' },
  routableProviders: ['p'],
  groups: [{ id: 'p', name: 'Primary', models: [{ id: 'pm', name: 'P model' }, { id: 'px', name: 'P extra' }] }],
  failures: [],
}

function fill(template: string, params?: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params?.[name]))
}

function fixture(options: { value?: Partial<FallbackConfig>; writable?: boolean } = {}) {
  const formState = createSnapshotStore<ConfigFormSnapshot<FallbackConfig>>({
    status: 'ready', value: { chain: [], ...options.value },
    base: {}, user: {}, revision: 1, writable: options.writable ?? true, mode: 'host',
  })
  const set = vi.fn(async (field: string, value: unknown) => {
    formState.update((state) => { state.value = { ...state.value!, [field]: value } })
    return true
  })
  const form: ConfigForm<FallbackConfig> = {
    getSnapshot: () => formState.getSnapshot(), subscribe: listener => formState.subscribe(listener),
    set, unset: vi.fn(), mutate: vi.fn(),
  }
  const preference = new ChainPreference(form)
  const props = {
    useFallback: bindSnapshotSelector(formState),
    useCatalog: bindSnapshotSelector(createSnapshotStore<ModelCatalog | null>(CATALOG)),
    useMutation: bindSnapshotSelector(preference.state),
    setChain: (chain: readonly FallbackRoute[]) => preference.setChain(chain),
    setOption: <F extends FallbackOption>(field: F, value: NonNullable<FallbackConfig[F]>) => preference.setOption(field, value),
    health: new Map(),
    t: (key: keyof typeof en, params?: Record<string, unknown>) => fill(en[key], params),
  } as ComponentProps<typeof FallbackCard>
  return { props, set }
}

function expand(): void {
  fireEvent.click(screen.getByRole('button', { name: en['fallback.expand'] }))
}

describe('fallback for other models', () => {
  it('AC-13 starts collapsed and persists chain edits through the llm-fallback form', async () => {
    const { props, set } = fixture()
    render(<FallbackCard {...props} />)
    expect(screen.getByText(en['fallback.title'])).toBeTruthy()
    expect(document.querySelector('[data-settings-row="fallback"]')).not.toBeNull()
    const toggle = screen.getByRole('button', { name: en['fallback.expand'] })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByLabelText(en['fallback.provider'])).toBeNull()
    expand()
    expect(screen.getByRole('button', { name: en['fallback.collapse'] }).getAttribute('aria-expanded')).toBe('true')
    fireEvent.change(screen.getByLabelText(en['fallback.model']), { target: { value: 'px' } })
    fireEvent.click(screen.getByRole('button', { name: en['fallback.add'] }))
    await waitFor(() => { expect(set).toHaveBeenCalledExactlyOnceWith('chain', [{ provider: 'p', model: 'px' }]) })
    fireEvent.click(screen.getByRole('button', { name: en['fallback.collapse'] }))
    expect(screen.queryByLabelText(en['fallback.provider'])).toBeNull()
  })

  it('AC-13 writes each advanced switch at once and shows the Host defaults', async () => {
    const { props, set } = fixture()
    render(<FallbackCard {...props} />)
    expand()
    const back = screen.getByRole('switch', { name: en['fallback.returnToPrimary'] })
    const images = screen.getByRole('switch', { name: en['fallback.allowTextOnly'] })
    expect(back.getAttribute('aria-checked')).toBe('true')
    expect(images.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByLabelText(en['fallback.defaultCooldown'])).toHaveProperty('value', '300')
    expect(screen.getByLabelText(en['fallback.maxCooldown'])).toHaveProperty('value', '86400')
    fireEvent.click(back)
    await waitFor(() => { expect(set).toHaveBeenLastCalledWith('returnToPrimary', false) })
    fireEvent.click(images)
    await waitFor(() => { expect(set).toHaveBeenLastCalledWith('allowTextOnlyWithImages', true) })
  })

  it('AC-13 writes a cooldown in seconds on blur, and only a valid changed one', async () => {
    const { props, set } = fixture({ value: { defaultCooldownMs: 60_000, maxCooldownMs: 3_600_000 } })
    render(<FallbackCard {...props} />)
    expand()
    const short = screen.getByLabelText(en['fallback.defaultCooldown']) as HTMLInputElement
    expect(short.value).toBe('60')
    fireEvent.blur(short)
    fireEvent.change(short, { target: { value: '0' } })
    expect(short.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText(en['fallback.cooldownInvalid'])).toBeTruthy()
    fireEvent.blur(short)
    expect(short.value).toBe('60')
    expect(set).not.toHaveBeenCalled()
    fireEvent.change(short, { target: { value: '90' } })
    fireEvent.blur(short)
    await waitFor(() => { expect(set).toHaveBeenCalledExactlyOnceWith('defaultCooldownMs', 90_000) })
    const long = screen.getByLabelText(en['fallback.maxCooldown'])
    fireEvent.change(long, { target: { value: '7200' } })
    fireEvent.blur(long)
    await waitFor(() => { expect(set).toHaveBeenLastCalledWith('maxCooldownMs', 7_200_000) })
  })

  it('AC-13 locks every control of a read-only form', () => {
    const { props } = fixture({ writable: false, value: { returnToPrimary: false, allowTextOnlyWithImages: true } })
    render(<FallbackCard {...props} />)
    expand()
    expect(screen.getByRole('switch', { name: en['fallback.returnToPrimary'] }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('switch', { name: en['fallback.returnToPrimary'] }).getAttribute('aria-checked')).toBe('false')
    expect(screen.getByRole('switch', { name: en['fallback.allowTextOnly'] }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByLabelText(en['fallback.maxCooldown']).hasAttribute('disabled')).toBe(true)
  })
})
