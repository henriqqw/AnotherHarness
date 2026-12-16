// @vitest-environment jsdom
/** The collapsed fallback card writes the chain and its advanced fields through `llm-fallback` (spec client/0004 AC-13). */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { bindSnapshotSelector } from '@squidharness/squid-client-test-runtime'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import type { ModelCatalog } from '@squidharness/squid-api-session-controller/types'
import type { ConfigForm, ConfigFormSnapshot } from '@squidharness/squid-client-ui-settings/client'
import type { FallbackRoute } from '@squidharness/squid-llm-fallback/types'
import { FallbackCard, secondsToMs } from '../src/client/FallbackCard.tsx'
import { ChainPreference, chainEntryIssue, type FallbackConfig } from '../src/client/fallback-chain.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const CATALOG: ModelCatalog = {
  default: { provider: 'p', model: 'pm' },
  routableProviders: ['p', 'f'],
  groups: [
    { id: 'p', name: 'Primary', models: [{ id: 'pm', name: 'P model' }] },
    {
      id: 'f',
      name: 'Fallback',
      models: [
        { id: 'fm', name: 'F model', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } },
        { id: 'fx', name: 'F extra' },
      ],
    },
    { id: 'combo', name: 'Combos', models: [{ id: 'fast', name: 'Fast' }] },
  ],
  failures: [{ id: 'down', name: 'Down', message: 'listing failed' }],
}

function fill(template: string, params?: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params?.[name]))
}

function fixture(options: {
  value?: FallbackConfig
  writable?: boolean
  accept?: boolean
  catalog?: ModelCatalog | null
  loading?: boolean
} = {}) {
  const formState = createSnapshotStore<ConfigFormSnapshot<FallbackConfig>>({
    status: options.loading === true ? 'loading' : 'ready',
    value: options.loading === true ? undefined : options.value ?? { chain: [] },
    base: {}, user: {}, revision: 1, writable: options.writable ?? true, mode: 'host',
  })
  const set = vi.fn(async (field: string, value: unknown) => {
    if (options.accept === false) return false
    formState.update((state) => { state.value = { ...state.value as FallbackConfig, [field]: value } })
    return true
  })
  const form: ConfigForm<FallbackConfig> = {
    getSnapshot: () => formState.getSnapshot(), subscribe: listener => formState.subscribe(listener),
    set, unset: vi.fn(), mutate: vi.fn(),
  }
  const preference = new ChainPreference(form)
  const catalog = createSnapshotStore<ModelCatalog | null>(options.catalog === undefined ? CATALOG : options.catalog)
  const props = {
    useFallback: bindSnapshotSelector(formState),
    useCatalog: bindSnapshotSelector(catalog),
    useMutation: bindSnapshotSelector(preference.state),
    setChain: (chain: readonly FallbackRoute[]) => preference.setChain(chain),
    setAdvanced: (field: Parameters<ChainPreference['setAdvanced']>[0], value: number | boolean) => preference.setAdvanced(field, value),
    health: { f: 'rate-limited' },
    t: (key: keyof typeof en, params?: Record<string, unknown>) => fill(en[key], params),
  } as ComponentProps<typeof FallbackCard>
  return { props, set }
}

function open(): void {
  fireEvent.click(screen.getByRole('button', { name: en['fallback.show'] }))
}

describe('fallback card (spec client/0004 AC-13)', () => {
  it('AC-13 stays collapsed until opened', () => {
    const { props } = fixture()
    render(<FallbackCard {...props} />)
    expect(screen.getByText(en['fallback.title'])).toBeTruthy()
    expect(screen.queryByText(en['fallback.empty'])).toBeNull()
    open()
    expect(screen.getByText(en['fallback.empty'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en['fallback.hide'] }))
    expect(screen.queryByText(en['fallback.empty'])).toBeNull()
  })

  it('AC-13 adds a chain entry as a whole-chain write, never offering the combo route', async () => {
    const { props, set } = fixture()
    render(<FallbackCard {...props} />)
    open()
    const picker = screen.getByLabelText(en['fallback.model']) as HTMLSelectElement
    expect([...picker.options].map(option => option.value).some(value => value.includes('combo'))).toBe(false)
    fireEvent.change(picker, { target: { value: JSON.stringify(['f', 'fx']) } })
    fireEvent.click(screen.getByRole('button', { name: en['fallback.add'] }))
    await waitFor(() => { expect(screen.getByText('Fallback · F extra')).toBeTruthy() })
    expect(set).toHaveBeenCalledExactlyOnceWith('chain', [{ provider: 'f', model: 'fx' }])
    expect(screen.getByRole('img', { name: en['health.rate-limited'] })).toBeTruthy()
  })

  it('AC-13 flags entries the catalog cannot serve and leaves them unchecked before it loads', () => {
    const chain: FallbackRoute[] = [
      { provider: 'gone', model: 'x' },
      { provider: 'p', model: 'nope' },
      { provider: 'f', model: 'fx', reasoningEffort: 'high' as FallbackRoute['reasoningEffort'] & string },
      { provider: 'down', model: 'y' },
    ]
    expect(chain.map(entry => chainEntryIssue(entry, CATALOG))).toEqual(['provider', 'model', 'effort', undefined])
    const { props } = fixture({ value: { chain } })
    render(<FallbackCard {...props} />)
    open()
    expect(screen.getAllByRole('note').map(note => note.textContent)).toEqual([
      en['fallback.issue.provider'], en['fallback.issue.model'], en['fallback.issue.effort'],
    ])
    cleanup()
    const unchecked = fixture({ value: { chain }, catalog: null })
    render(<FallbackCard {...unchecked.props} />)
    open()
    expect(screen.queryAllByRole('note')).toHaveLength(0)
    expect(screen.queryByText(en['route.noneLeft'])).toBeNull()
  })

  it('AC-13 writes the advanced fields one at a time', async () => {
    const { props, set } = fixture({
      value: { chain: [], defaultCooldownMs: 60_000, returnToPrimary: true, allowTextOnlyWithImages: false },
    })
    render(<FallbackCard {...props} />)
    open()
    const cooldown = screen.getByLabelText(en['fallback.defaultCooldown']) as HTMLInputElement
    expect(cooldown.value).toBe('60')
    // Leaving an untouched field writes nothing.
    fireEvent.blur(cooldown)
    fireEvent.change(cooldown, { target: { value: '90' } })
    fireEvent.keyDown(cooldown, { key: 'Enter' })
    await waitFor(() => { expect(set).toHaveBeenCalledWith('defaultCooldownMs', 90_000) })
    const longest = screen.getByLabelText(en['fallback.maxCooldown']) as HTMLInputElement
    expect(longest.value).toBe('86400')
    fireEvent.change(longest, { target: { value: 'soon' } })
    expect(longest.getAttribute('aria-invalid')).toBe('true')
    fireEvent.blur(longest)
    fireEvent.change(longest, { target: { value: '5' } })
    fireEvent.keyDown(longest, { key: 'Escape' })
    expect(longest.value).toBe('86400')
    fireEvent.click(screen.getByRole('switch', { name: en['fallback.returnToPrimary'] }))
    await waitFor(() => { expect(set).toHaveBeenCalledWith('returnToPrimary', false) })
    fireEvent.click(screen.getByRole('switch', { name: en['fallback.allowTextOnly'] }))
    await waitFor(() => { expect(set).toHaveBeenCalledWith('allowTextOnlyWithImages', true) })
    expect(set).toHaveBeenCalledTimes(3)
  })

  it('AC-13 reports a refused write and locks a loading form', async () => {
    const { props } = fixture({ accept: false, value: { chain: [] } })
    render(<FallbackCard {...props} />)
    open()
    fireEvent.click(screen.getByRole('button', { name: en['fallback.add'] }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(en['fallback.saveFailed']) })
    cleanup()
    const loading = fixture({ loading: true })
    render(<FallbackCard {...loading.props} />)
    open()
    expect(screen.getByRole('button', { name: en['fallback.add'] }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('switch', { name: en['fallback.returnToPrimary'] }).hasAttribute('disabled')).toBe(true)
  })

  it('AC-13 parses whole positive seconds only', () => {
    expect(secondsToMs(' 12 ')).toBe(12_000)
    expect(secondsToMs('0')).toBeUndefined()
    expect(secondsToMs('1.5')).toBeUndefined()
    expect(secondsToMs('9'.repeat(20))).toBeUndefined()
  })
})
