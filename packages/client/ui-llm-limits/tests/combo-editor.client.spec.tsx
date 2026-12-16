// @vitest-environment jsdom
/** The Combos section edits named combos of `llm-fallback` as whole-list writes (spec client/0004 AC-13). */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { bindSnapshotSelector } from '@squidharness/squid-client-test-runtime'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import type { ModelCatalog } from '@squidharness/squid-api-session-controller/types'
import type { ConfigForm, ConfigFormSnapshot } from '@squidharness/squid-client-ui-settings/client'
import { UNDO_HOLD_MS } from '@squidharness/squid-client-ui-primitives'
import { CombosSection, comboIdFrom } from '../src/client/CombosSection.tsx'
import { ChainPreference, type ComboConfig, type FallbackConfig } from '../src/client/fallback-chain.ts'
import type { FallbackRoute } from '@squidharness/squid-llm-fallback/types'
import { healthTone, movedRoute, pickerOptions } from '../src/client/RouteList.tsx'
import { en } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const CATALOG: ModelCatalog = {
  default: { provider: 'p', model: 'pm' },
  routableProviders: ['p', 'f', 'combo'],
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
  failures: [],
}

function fill(template: string, params?: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params?.[name]))
}

const FAST: ComboConfig = { id: 'fast', name: 'Fast', entries: [{ provider: 'p', model: 'pm' }, { provider: 'f', model: 'fm' }] }

function fixture(options: { combos?: ComboConfig[]; writable?: boolean; accept?: boolean } = {}) {
  const formState = createSnapshotStore<ConfigFormSnapshot<FallbackConfig>>({
    status: 'ready',
    value: { chain: [], combos: options.combos ?? [] },
    base: {}, user: {}, revision: 1, writable: options.writable ?? true, mode: 'host',
  })
  const set = vi.fn(async (_field: string, combos: unknown) => {
    if (options.accept === false) return false
    formState.update((state) => { state.value = { chain: [], combos: combos as ComboConfig[] } })
    return true
  })
  const form: ConfigForm<FallbackConfig> = {
    getSnapshot: () => formState.getSnapshot(), subscribe: listener => formState.subscribe(listener),
    set, unset: vi.fn(), mutate: vi.fn(),
  }
  const preference = new ChainPreference(form)
  const catalog = createSnapshotStore<ModelCatalog | null>(CATALOG)
  const saved = vi.fn()
  const setUnsaved = vi.fn()
  const props = {
    useFallback: bindSnapshotSelector(formState),
    useCatalog: bindSnapshotSelector(catalog),
    useMutation: bindSnapshotSelector(preference.state),
    setCombos: (combos: readonly ComboConfig[]) => preference.setCombos(combos),
    health: { p: 'ok', f: 'auth' },
    saved,
    setUnsaved,
    t: (key: keyof typeof en, params?: Record<string, unknown>) => fill(en[key], params),
  } as ComponentProps<typeof CombosSection>
  return { props, set, saved, setUnsaved }
}

describe('combo editor (spec client/0004 AC-13)', () => {
  it('AC-13 lists each combo as a card with its models as chips and their health dots', () => {
    const { props } = fixture({ combos: [FAST] })
    const { container } = render(<CombosSection {...props} />)
    expect(screen.getByText(en['combos.title'])).toBeTruthy()
    const card = container.querySelector('[data-settings-row="combo:fast"]') as HTMLElement
    expect(within(card).getByText('Fast')).toBeTruthy()
    expect(within(card).getByText('combo/fast')).toBeTruthy()
    expect(within(card).getByText('Primary · P model')).toBeTruthy()
    expect(within(card).getByText('Fallback · F model')).toBeTruthy()
    expect([...card.querySelectorAll('[data-tone]')].map(dot => dot.getAttribute('data-tone'))).toEqual(['good', 'bad'])
  })

  it('AC-13 shows an empty state without combos', () => {
    const { props } = fixture()
    render(<CombosSection {...props} />)
    expect(screen.getByText(en['combos.empty'])).toBeTruthy()
  })

  it('AC-13 creates a combo: id derived from the name, models picked by search, never the combo route', async () => {
    const { props, set, saved, setUnsaved } = fixture()
    render(<CombosSection {...props} />)
    fireEvent.click(screen.getByRole('button', { name: en['combos.new'] }))
    fireEvent.change(screen.getByLabelText(en['combos.name']), { target: { value: 'Fast Coding!' } })
    expect(screen.getByLabelText<HTMLInputElement>(en['combos.id']).value).toBe('fast-coding')
    expect(setUnsaved).toHaveBeenLastCalledWith(true)
    const picker = screen.getByLabelText(en['fallback.model']) as HTMLSelectElement
    expect([...picker.options].map(option => option.textContent)).toEqual(['Primary · P model', 'Fallback · F model', 'Fallback · F extra'])
    fireEvent.change(screen.getByLabelText(en['route.search']), { target: { value: 'extra' } })
    expect([...picker.options].map(option => option.textContent)).toEqual(['Fallback · F extra'])
    fireEvent.click(screen.getByRole('button', { name: en['fallback.add'] }))
    fireEvent.change(screen.getByLabelText(en['route.search']), { target: { value: 'nothing' } })
    expect(screen.getByText(en['route.noMatch'])).toBeTruthy()
    fireEvent.change(screen.getByLabelText(en['route.search']), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: en['fallback.add'] }))
    fireEvent.click(screen.getByRole('button', { name: en['combos.save'] }))
    await waitFor(() => { expect(saved).toHaveBeenCalledTimes(1) })
    expect(set).toHaveBeenCalledExactlyOnceWith('combos', [{
      id: 'fast-coding', name: 'Fast Coding!', entries: [{ provider: 'f', model: 'fx' }, { provider: 'p', model: 'pm' }],
    }])
    expect(setUnsaved).toHaveBeenLastCalledWith(false)
    expect(screen.queryByLabelText(en['combos.name'])).toBeNull()
  })

  it('AC-13 flags an invalid or taken id and refuses to save', () => {
    const { props, set } = fixture({ combos: [FAST] })
    render(<CombosSection {...props} />)
    fireEvent.click(screen.getByRole('button', { name: en['combos.new'] }))
    fireEvent.change(screen.getByLabelText(en['combos.name']), { target: { value: 'Fast' } })
    expect(screen.getByRole('alert').textContent).toBe(en['combos.idTaken'])
    fireEvent.change(screen.getByLabelText(en['combos.id']), { target: { value: '-Bad' } })
    expect(screen.getByRole('alert').textContent).toBe(en['combos.idInvalid'])
    expect(screen.getByRole('button', { name: en['combos.save'] }).hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText(en['combos.id']), { target: { value: 'fast-2' } })
    expect(screen.getByText(fill(en['combos.idHint'], { id: 'fast-2' }))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en['combos.cancel'] }))
    expect(set).not.toHaveBeenCalled()
  })

  it('AC-13 edits a combo: reorders by keyboard and by drag, sets an effort, removes an entry', async () => {
    const { props, set } = fixture({ combos: [FAST] })
    render(<CombosSection {...props} />)
    fireEvent.click(screen.getByRole('button', { name: fill(en['combos.editLabel'], { name: 'Fast' }) }))
    fireEvent.click(screen.getByRole('button', { name: fill(en['fallback.moveDown'], { route: 'Primary · P model' }) }))
    const items = () => screen.getAllByRole('listitem').filter(item => item.getAttribute('draggable') !== null)
    expect(items()[0]!.textContent).toContain('F model')
    // Drag the second entry back onto the first.
    const dataTransfer = { effectAllowed: '' }
    fireEvent.dragStart(items()[1]!, { dataTransfer })
    fireEvent.dragOver(items()[0]!, { dataTransfer })
    fireEvent.drop(items()[0]!, { dataTransfer })
    fireEvent.dragEnd(items()[0]!, { dataTransfer })
    expect(items()[0]!.textContent).toContain('P model')
    fireEvent.change(screen.getByLabelText(fill(en['fallback.effortLabel'], { route: 'Fallback · F model' })), { target: { value: 'high' } })
    fireEvent.click(screen.getByRole('button', { name: fill(en['fallback.moveUp'], { route: 'Fallback · F model' }) }))
    fireEvent.click(screen.getByRole('button', { name: fill(en['fallback.removeEntry'], { route: 'Primary · P model' }) }))
    fireEvent.click(screen.getByRole('button', { name: en['combos.save'] }))
    await waitFor(() => { expect(set).toHaveBeenCalledTimes(1) })
    expect(set).toHaveBeenCalledWith('combos', [{ id: 'fast', name: 'Fast', entries: [{ provider: 'f', model: 'fm', reasoningEffort: 'high' }] }])
  })

  it('AC-13 keeps the editor open with an alert when the Host refuses the write', async () => {
    const { props, saved } = fixture({ combos: [FAST], accept: false })
    render(<CombosSection {...props} />)
    fireEvent.click(screen.getByRole('button', { name: fill(en['combos.editLabel'], { name: 'Fast' }) }))
    fireEvent.change(screen.getByLabelText(en['combos.name']), { target: { value: 'Faster' } })
    fireEvent.click(screen.getByRole('button', { name: en['combos.save'] }))
    await waitFor(() => { expect(screen.getByText(en['combos.saveFailed'])).toBeTruthy() })
    expect(saved).not.toHaveBeenCalled()
    expect(screen.getByLabelText(en['combos.name'])).toBeTruthy()
  })

  it('AC-13 duplicates a combo into a new draft named as a copy', async () => {
    const { props, set } = fixture({ combos: [FAST] })
    render(<CombosSection {...props} />)
    fireEvent.click(screen.getByRole('button', { name: fill(en['combos.more'], { name: 'Fast' }) }))
    fireEvent.click(screen.getByRole('menuitem', { name: en['combos.duplicate'] }))
    expect(screen.getByLabelText<HTMLInputElement>(en['combos.name']).value).toBe('Fast copy')
    expect(screen.getByLabelText<HTMLInputElement>(en['combos.id']).value).toBe('fast-copy')
    fireEvent.click(screen.getByRole('button', { name: en['combos.save'] }))
    await waitFor(() => { expect(set).toHaveBeenCalledTimes(1) })
    expect(set).toHaveBeenCalledWith('combos', [FAST, { ...FAST, id: 'fast-copy', name: 'Fast copy' }])
  })

  it('AC-13 deletes behind an undo toast and writes once the window ends', async () => {
    vi.useFakeTimers()
    const { props, set } = fixture({ combos: [FAST, { id: 'slow', name: 'Slow', entries: [] }] })
    const { container } = render(<CombosSection {...props} />)
    const remove = (): void => {
      fireEvent.click(screen.getByRole('button', { name: fill(en['combos.more'], { name: 'Fast' }) }))
      fireEvent.click(screen.getByRole('menuitem', { name: en['combos.delete'] }))
      fireEvent.click(screen.getByRole('button', { name: en['combos.delete'] }))
    }
    remove()
    expect(container.querySelector('[data-settings-row="combo:fast"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en['combos.undo'] }))
    expect(container.querySelector('[data-settings-row="combo:fast"]')).not.toBeNull()
    remove()
    await act(async () => { vi.advanceTimersByTime(UNDO_HOLD_MS + 1000) })
    expect(set).toHaveBeenCalledExactlyOnceWith('combos', [{ id: 'slow', name: 'Slow', entries: [] }])
  })

  it('AC-13 names an unlisted model by its ids, refuses an early submit, and toggles the editor closed', () => {
    const odd: ComboConfig = { id: 'odd', name: 'Odd', entries: [{ provider: 'gone', model: 'x' }] }
    const { props, set } = fixture({ combos: [FAST, odd] })
    const { container } = render(<CombosSection {...props} />)
    const card = container.querySelector('[data-settings-row="combo:odd"]') as HTMLElement
    expect(within(card).getByText('gone/x')).toBeTruthy()
    expect(card.querySelector('[data-tone]')).toBeNull()
    const edit = screen.getByRole('button', { name: fill(en['combos.editLabel'], { name: 'Odd' }) })
    fireEvent.click(edit)
    // Nothing changed yet, so Enter in a field saves nothing.
    fireEvent.submit(screen.getByLabelText(en['combos.name']).closest('form')!)
    expect(set).not.toHaveBeenCalled()
    fireEvent.click(edit)
    expect(screen.queryByLabelText(en['combos.name'])).toBeNull()
  })

  it('AC-13 saves an edited combo in place and deletes the combo being edited', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const slow: ComboConfig = { id: 'slow', name: 'Slow', entries: [] }
    const { props, set } = fixture({ combos: [FAST, slow] })
    render(<CombosSection {...props} />)
    fireEvent.click(screen.getByRole('button', { name: fill(en['combos.editLabel'], { name: 'Slow' }) }))
    fireEvent.change(screen.getByLabelText(en['combos.name']), { target: { value: 'Slower' } })
    fireEvent.click(screen.getByRole('button', { name: en['combos.save'] }))
    await waitFor(() => { expect(set).toHaveBeenCalledTimes(1) })
    expect(set).toHaveBeenLastCalledWith('combos', [FAST, { ...slow, name: 'Slower' }])
    fireEvent.click(screen.getByRole('button', { name: fill(en['combos.editLabel'], { name: 'Fast' }) }))
    fireEvent.click(screen.getByRole('button', { name: fill(en['combos.more'], { name: 'Fast' }) }))
    fireEvent.click(screen.getByRole('menuitem', { name: en['combos.delete'] }))
    fireEvent.click(screen.getByRole('button', { name: en['combos.delete'] }))
    expect(screen.queryByLabelText(en['combos.name'])).toBeNull()
    await act(async () => { vi.advanceTimersByTime(UNDO_HOLD_MS + 1000) })
    expect(set).toHaveBeenLastCalledWith('combos', [{ ...slow, name: 'Slower' }])
  })

  it('AC-13 reads a namespace that stores no combos as none', () => {
    const { props } = fixture()
    const noCombos = createSnapshotStore<ConfigFormSnapshot<FallbackConfig>>({
      status: 'ready', value: { chain: [] }, base: {}, user: {}, revision: 1, writable: true, mode: 'host',
    })
    render(<CombosSection {...props} useFallback={bindSnapshotSelector(noCombos)} />)
    expect(screen.getByText(en['combos.empty'])).toBeTruthy()
  })

  it('AC-13 restores the model default effort, ignores a stray drop, and says when every model is listed', () => {
    const full: ComboConfig = {
      id: 'all', name: 'All',
      entries: [
        { provider: 'p', model: 'pm' },
        { provider: 'f', model: 'fm', reasoningEffort: 'high' as FallbackRoute['reasoningEffort'] & string },
        { provider: 'f', model: 'fx' },
      ],
    }
    const { props, set } = fixture({ combos: [full] })
    render(<CombosSection {...props} />)
    fireEvent.click(screen.getByRole('button', { name: fill(en['combos.editLabel'], { name: 'All' }) }))
    expect(screen.getByText(en['route.noneLeft'])).toBeTruthy()
    const effort = screen.getByLabelText<HTMLSelectElement>(fill(en['fallback.effortLabel'], { route: 'Fallback · F model' }))
    fireEvent.change(effort, { target: { value: '' } })
    expect(effort.value).toBe('')
    const items = screen.getAllByRole('listitem').filter(item => item.getAttribute('draggable') !== null)
    const dataTransfer = { effectAllowed: '' }
    fireEvent.dragOver(items[0]!, { dataTransfer })
    fireEvent.drop(items[0]!, { dataTransfer })
    fireEvent.dragStart(items[1]!, { dataTransfer })
    fireEvent.drop(items[1]!, { dataTransfer })
    expect(screen.getAllByRole('listitem').filter(item => item.getAttribute('draggable') !== null)[1]!.textContent).toContain('F model')
    expect(set).not.toHaveBeenCalled()
  })

  it('AC-13 locks every control while the namespace is read-only', () => {
    const { props } = fixture({ combos: [FAST], writable: false })
    render(<CombosSection {...props} />)
    expect(screen.getByRole('button', { name: en['combos.new'] }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: fill(en['combos.editLabel'], { name: 'Fast' }) }).hasAttribute('disabled')).toBe(true)
  })
})

describe('route list helpers', () => {
  it('AC-13 derives ids, moves entries, and filters picker options', () => {
    expect(comboIdFrom('  Ünïcode -- Mix 2 ')).toBe('unicode-mix-2')
    expect(comboIdFrom('!!!')).toBe('')
    expect(comboIdFrom('a'.repeat(70))).toHaveLength(64)
    expect(movedRoute([{ provider: 'a', model: '1' }, { provider: 'b', model: '2' }], 0, 1))
      .toEqual([{ provider: 'b', model: '2' }, { provider: 'a', model: '1' }])
    expect(pickerOptions(null, [], '')).toEqual([])
    expect(pickerOptions(CATALOG, [{ provider: 'p', model: 'pm' }], 'f').map(option => option.route.model)).toEqual(['fm', 'fx'])
    expect(['ok', 'rate-limited', 'unverifiable', 'checking', 'auth', 'failed'].map(dot => healthTone(dot as never)))
      .toEqual(['good', 'warn', 'neutral', 'checking', 'bad', 'bad'])
  })
})
