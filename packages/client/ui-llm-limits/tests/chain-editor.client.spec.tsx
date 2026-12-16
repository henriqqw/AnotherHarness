// @vitest-environment jsdom
/** The chain editor writes whole chains through the `llm-fallback` form and flags entries the catalog cannot serve. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { bindSnapshotSelector } from '@squidharness/squid-client-test-runtime'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import type { ModelCatalog } from '@squidharness/squid-api-session-controller/types'
import type { ConfigForm, ConfigFormSnapshot } from '@squidharness/squid-client-ui-settings/client'
import type { FallbackRoute } from '@squidharness/squid-llm-fallback/types'
import { ChainEditor } from '../src/client/ChainEditor.tsx'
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
  ],
  failures: [{ id: 'down', name: 'Down', message: 'listing failed' }],
}

function fill(template: string, params?: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params?.[name]))
}

function fixture(options: { chain?: FallbackRoute[]; writable?: boolean; catalog?: ModelCatalog | null; loading?: boolean } = {}) {
  const formState = createSnapshotStore<ConfigFormSnapshot<FallbackConfig>>({
    status: options.loading === true ? 'loading' : 'ready',
    value: options.loading === true ? undefined : { chain: options.chain ?? [] },
    base: {}, user: {}, revision: 1, writable: options.writable ?? true, mode: 'host',
  })
  const set = vi.fn(async (_field: string, chain: unknown) => {
    formState.update((state) => { state.value = { chain: chain as FallbackRoute[] } })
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
    t: (key: keyof typeof en, params?: Record<string, unknown>) => fill(en[key], params),
  } as ComponentProps<typeof ChainEditor>
  return { props, set, formState }
}

const F = { provider: 'f', model: 'fm' }
const P = { provider: 'p', model: 'pm' }

describe('fallback chain editor', () => {
  it('AC-11 adds an entry through the llm-fallback form', async () => {
    const { props, set } = fixture()
    render(<ChainEditor {...props} />)
    expect(screen.getByText(en['fallback.empty'])).toBeTruthy()
    fireEvent.change(screen.getByLabelText(en['fallback.provider']), { target: { value: 'f' } })
    fireEvent.change(screen.getByLabelText(en['fallback.model']), { target: { value: 'fx' } })
    fireEvent.click(screen.getByRole('button', { name: en['fallback.add'] }))
    await waitFor(() => { expect(screen.getByText('f/fx')).toBeTruthy() })
    expect(set).toHaveBeenCalledExactlyOnceWith('chain', [{ provider: 'f', model: 'fx' }])
    expect(screen.getByRole('button', { name: en['fallback.add'] }).hasAttribute('disabled')).toBe(true)
  })

  it('AC-3 never offers the virtual combo route as a chain provider', () => {
    const { props } = fixture({
      catalog: { ...CATALOG, groups: [{ id: 'combo', name: 'Combos', models: [{ id: 'work', name: 'Work' }] }, ...CATALOG.groups] },
    })
    render(<ChainEditor {...props} />)
    const providers = screen.getByLabelText(en['fallback.provider'])
    expect([...providers.querySelectorAll('option')].map(option => option.getAttribute('value'))).toEqual(['p', 'f'])
  })

  it('AC-11 removes, reorders, and edits entries as whole-chain writes', async () => {
    const { props, set } = fixture({ chain: [F, P] })
    render(<ChainEditor {...props} />)
    expect(screen.getByRole('button', { name: fill(en['fallback.moveUp'], { route: 'f/fm' }) }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: fill(en['fallback.moveDown'], { route: 'f/fm' }) }))
    await waitFor(() => { expect(set).toHaveBeenLastCalledWith('chain', [P, F]) })
    fireEvent.click(screen.getByRole('button', { name: fill(en['fallback.moveUp'], { route: 'f/fm' }) }))
    await waitFor(() => { expect(set).toHaveBeenLastCalledWith('chain', [F, P]) })

    const effort = screen.getByLabelText(fill(en['fallback.effortLabel'], { route: 'f/fm' }))
    fireEvent.change(effort, { target: { value: 'high' } })
    await waitFor(() => { expect(set).toHaveBeenLastCalledWith('chain', [{ ...F, reasoningEffort: 'high' }, P]) })
    fireEvent.change(screen.getByLabelText(fill(en['fallback.effortLabel'], { route: 'f/fm' })), { target: { value: '' } })
    await waitFor(() => { expect(set).toHaveBeenLastCalledWith('chain', [F, P]) })

    fireEvent.click(screen.getByRole('button', { name: fill(en['fallback.removeEntry'], { route: 'p/pm' }) }))
    await waitFor(() => { expect(set).toHaveBeenLastCalledWith('chain', [F]) })
    expect(set).toHaveBeenCalledTimes(5)
  })

  it('AC-11 flags an unregistered provider, an unlisted model, and an effort the model does not offer', () => {
    const chain = [
      { provider: 'gone', model: 'x' },
      { provider: 'f', model: 'missing' },
      { provider: 'f', model: 'fm', reasoningEffort: 'max' },
      { provider: 'down', model: 'unknown' },
    ] as FallbackRoute[]
    const { props } = fixture({ chain })
    render(<ChainEditor {...props} />)
    const rows = screen.getAllByRole('listitem')
    expect(rows.map(row => row.dataset.issue)).toEqual(['provider', 'model', 'effort', undefined])
    expect(within(rows[0]!).getByRole('note').textContent).toBe(en['fallback.issue.provider'])
    expect(within(rows[1]!).getByRole('note').textContent).toBe(en['fallback.issue.model'])
    expect(within(rows[2]!).getByRole('note').textContent).toBe(en['fallback.issue.effort'])
    // The saved effort stays selectable so the flagged value is visible.
    const effort = within(rows[2]!).getByRole('combobox') as HTMLSelectElement
    expect(effort.value).toBe('max')
    expect([...effort.options].map(option => option.value)).toEqual(['', 'low', 'high', 'max'])
  })

  it('AC-11 checks a model without reasoning metadata against a requested effort', () => {
    expect(chainEntryIssue({ provider: 'f', model: 'fx', reasoningEffort: 'low' } as FallbackRoute, CATALOG)).toBe('effort')
    expect(chainEntryIssue({ provider: 'f', model: 'fx' }, CATALOG)).toBeUndefined()
  })

  it('AC-11 leaves entries unchecked until the catalog loads and locks a read-only form', () => {
    const { props } = fixture({ chain: [{ provider: 'gone', model: 'x' }], catalog: null, writable: false })
    render(<ChainEditor {...props} />)
    expect(screen.queryByRole('note')).toBeNull()
    expect(screen.getByRole('button', { name: fill(en['fallback.removeEntry'], { route: 'gone/x' }) }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByLabelText(en['fallback.provider']).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: en['fallback.add'] }).hasAttribute('disabled')).toBe(true)
  })

  it('AC-11 shows an empty, locked chain while the form loads', () => {
    const { props } = fixture({ loading: true })
    render(<ChainEditor {...props} />)
    expect(screen.getByText(en['fallback.empty'])).toBeTruthy()
    expect(screen.getByRole('button', { name: en['fallback.add'] }).hasAttribute('disabled')).toBe(true)
  })

  it.each(['refused', 'rejected'] as const)('AC-11 keeps the accepted chain and reports a %s write', async (failure) => {
    const { props, set } = fixture({ chain: [F] })
    if (failure === 'refused') set.mockResolvedValue(false)
    else set.mockRejectedValue(new Error('Disconnected'))
    render(<ChainEditor {...props} />)
    fireEvent.click(screen.getByRole('button', { name: fill(en['fallback.removeEntry'], { route: 'f/fm' }) }))
    expect((await screen.findByRole('alert')).textContent).toBe(en['fallback.saveFailed'])
    expect(screen.getByText('f/fm')).toBeTruthy()
  })

  it('AC-11 refuses a second write while one is pending', async () => {
    const { props, set } = fixture({ chain: [F] })
    const pending = Promise.withResolvers<boolean>()
    set.mockReturnValue(pending.promise)
    render(<ChainEditor {...props} />)
    fireEvent.click(screen.getByRole('button', { name: fill(en['fallback.removeEntry'], { route: 'f/fm' }) }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: fill(en['fallback.removeEntry'], { route: 'f/fm' }) }).hasAttribute('disabled')).toBe(true)
    })
    await props.setChain([])
    expect(set).toHaveBeenCalledTimes(1)
    pending.resolve(true)
    await waitFor(() => { expect(screen.queryByRole('alert')).toBeNull() })
  })
})
