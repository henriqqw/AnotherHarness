// @vitest-environment jsdom
/** The Combos section and its editor write the whole `combos` list through the `llm-fallback` form. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { bindSnapshotSelector } from '@anotherharness/ah-client-test-runtime'
import { createSnapshotStore } from '@anotherharness/ah-client-store'
import type { ModelCatalog } from '@anotherharness/ah-api-session-controller/types'
import type { ConfigForm, ConfigFormSnapshot } from '@anotherharness/ah-client-ui-settings/client'
import { CombosSection } from '../src/client/CombosSection.tsx'
import { ChainPreference, comboIdIssue, comboSlug, type ComboConfig, type FallbackConfig } from '../src/client/fallback-chain.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const CATALOG: ModelCatalog = {
  default: { provider: 'p', model: 'pm' },
  routableProviders: ['p', 'f'],
  groups: [
    { id: 'combo', name: 'Combos', models: [{ id: 'work', name: 'Work' }] },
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
  failures: [],
}

const WORK: ComboConfig = { id: 'work', name: 'Work', entries: [{ provider: 'f', model: 'fm' }, { provider: 'p', model: 'pm' }] }

function fill(template: string, params?: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params?.[name]))
}

const t = (key: keyof typeof en, params?: Record<string, unknown>) => fill(en[key], params)

function fixture(options: {
  combos?: ComboConfig[]
  writable?: boolean
  catalog?: ModelCatalog | null
  loading?: boolean
  health?: Map<string, { state: 'done' | 'error'; label: string }>
} = {}) {
  const formState = createSnapshotStore<ConfigFormSnapshot<FallbackConfig>>({
    status: options.loading === true ? 'loading' : 'ready',
    value: options.loading === true ? undefined : { chain: [], ...options.combos === undefined ? {} : { combos: options.combos } },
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
  const catalog = createSnapshotStore<ModelCatalog | null>(options.catalog === undefined ? CATALOG : options.catalog)
  const props = {
    useFallback: bindSnapshotSelector(formState),
    useCatalog: bindSnapshotSelector(catalog),
    useMutation: bindSnapshotSelector(preference.state),
    setCombos: (combos: readonly ComboConfig[]) => preference.setCombos(combos),
    health: options.health ?? new Map(),
    t,
  } as ComponentProps<typeof CombosSection>
  return { props, set, preference }
}

const button = (name: string) => screen.getByRole('button', { name })
const dialog = () => screen.getByRole('dialog')

function openNew(): void {
  fireEvent.click(button(en['combos.new']))
}

function entryRows(): HTMLElement[] {
  return within(screen.getByRole('list', { name: en['combos.entryList'] })).getAllByRole('listitem')
}

function entryOrder(): string[] {
  return entryRows().map(row => row.getAttribute('aria-label') ?? '')
}

describe('combos', () => {
  it('AC-13 derives the id from the name, keeps it editable, and flags an invalid or taken id', () => {
    const { props } = fixture({ combos: [WORK] })
    render(<CombosSection {...props} />)
    openNew()
    const name = within(dialog()).getByLabelText(en['combos.name'])
    const id = within(dialog()).getByLabelText(en['combos.id']) as HTMLInputElement
    const save = within(dialog()).getByRole('button', { name: en['combos.save'] })
    expect(save.hasAttribute('disabled')).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.change(name, { target: { value: '  My Work! 2 ' } })
    expect(id.value).toBe('my-work-2')
    expect(save.hasAttribute('disabled')).toBe(false)
    fireEvent.change(name, { target: { value: 'Work' } })
    expect(id.value).toBe('work')
    expect(within(dialog()).getByRole('alert').textContent).toBe(en['combos.idTaken'])
    expect(id.getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(id, { target: { value: '-bad' } })
    expect(within(dialog()).getByRole('alert').textContent).toBe(en['combos.idInvalid'])
    fireEvent.change(id, { target: { value: 'daily' } })
    fireEvent.change(name, { target: { value: 'Something else' } })
    expect(id.value).toBe('daily')
    fireEvent.change(name, { target: { value: ' ' } })
    expect(within(dialog()).getByText(en['combos.nameRequired'])).toBeTruthy()
    expect(save.hasAttribute('disabled')).toBe(true)
    fireEvent.click(within(dialog()).getByRole('button', { name: en['combos.cancel'] }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('AC-13 checks ids and slugs as llm-fallback does', () => {
    expect(comboSlug('--Ünïcode Name--')).toBe('n-code-name')
    expect(comboSlug('a'.repeat(70))).toHaveLength(64)
    expect(comboSlug(`${'a'.repeat(63)}-b`)).toBe('a'.repeat(63))
    expect(comboIdIssue('', [])).toBe('invalid')
    expect(comboIdIssue('ok-1', ['ok-1'])).toBe('taken')
    expect(comboIdIssue('ok-1', [])).toBeUndefined()
  })

  it('AC-13 offers every non-virtual model in a searchable list and refuses a duplicate entry', () => {
    const { props } = fixture()
    render(<CombosSection {...props} />)
    expect(screen.getByText(en['combos.empty'])).toBeTruthy()
    openNew()
    const list = () => within(dialog()).getByRole('list', { name: en['combos.search'] })
    expect(within(list()).getAllByRole('button').map(item => item.textContent)).toEqual([
      'Primary · P model', 'Fallback · F model', 'Fallback · F extra',
    ])
    const search = within(dialog()).getByRole('searchbox', { name: en['combos.search'] })
    fireEvent.change(search, { target: { value: 'EXTRA' } })
    expect(within(list()).getAllByRole('button').map(item => item.textContent)).toEqual(['Fallback · F extra'])
    fireEvent.change(search, { target: { value: 'nothing' } })
    expect(within(dialog()).getByText(en['combos.noMatches'])).toBeTruthy()
    fireEvent.change(search, { target: { value: '' } })
    expect(within(dialog()).getByText(en['combos.noEditorEntries'])).toBeTruthy()
    const add = within(list()).getByRole('button', { name: fill(en['combos.addEntry'], { model: 'F model', provider: 'Fallback' }) })
    fireEvent.click(add)
    expect(add.hasAttribute('disabled')).toBe(true)
    expect(entryOrder()).toEqual(['Fallback · F model'])
  })

  it('AC-13 reorders entries by drag and by keyboard, and removes them', () => {
    const { props } = fixture({ combos: [{ id: 'three', name: 'Three', entries: [{ provider: 'p', model: 'pm' }, { provider: 'f', model: 'fm' }, { provider: 'f', model: 'fx' }] }] })
    render(<CombosSection {...props} />)
    fireEvent.click(button(fill(en['combos.editLabel'], { name: 'Three' })))
    expect(entryOrder()).toEqual(['Primary · P model', 'Fallback · F model', 'Fallback · F extra'])
    // Drag the last entry onto the first.
    fireEvent.dragStart(entryRows()[2]!)
    fireEvent.dragOver(entryRows()[0]!)
    fireEvent.drop(entryRows()[0]!)
    expect(entryOrder()).toEqual(['Fallback · F extra', 'Primary · P model', 'Fallback · F model'])
    // A drop on the dragged row itself, and a drop without a drag, change nothing.
    fireEvent.dragStart(entryRows()[1]!)
    fireEvent.drop(entryRows()[1]!)
    fireEvent.drop(entryRows()[0]!)
    fireEvent.dragStart(entryRows()[1]!)
    fireEvent.dragEnd(entryRows()[1]!)
    fireEvent.drop(entryRows()[0]!)
    expect(entryOrder()).toEqual(['Fallback · F extra', 'Primary · P model', 'Fallback · F model'])
    // Alt+Arrow moves the focused row; other keys, edges, and keys from inner controls do not.
    fireEvent.keyDown(entryRows()[0]!, { key: 'ArrowDown', altKey: true })
    expect(entryOrder()).toEqual(['Primary · P model', 'Fallback · F extra', 'Fallback · F model'])
    fireEvent.keyDown(entryRows()[2]!, { key: 'ArrowUp', altKey: true })
    expect(entryOrder()).toEqual(['Primary · P model', 'Fallback · F model', 'Fallback · F extra'])
    fireEvent.keyDown(entryRows()[0]!, { key: 'ArrowUp', altKey: true })
    fireEvent.keyDown(entryRows()[2]!, { key: 'ArrowDown', altKey: true })
    fireEvent.keyDown(entryRows()[0]!, { key: 'ArrowDown' })
    fireEvent.keyDown(entryRows()[0]!, { key: 'Home', altKey: true })
    fireEvent.keyDown(within(entryRows()[0]!).getByRole('button', { name: fill(en['fallback.moveDown'], { route: 'p/pm' }) }), { key: 'ArrowDown', altKey: true })
    expect(entryOrder()).toEqual(['Primary · P model', 'Fallback · F model', 'Fallback · F extra'])
    fireEvent.click(button(fill(en['fallback.moveDown'], { route: 'p/pm' })))
    fireEvent.click(button(fill(en['fallback.moveUp'], { route: 'f/fx' })))
    expect(entryOrder()).toEqual(['Fallback · F model', 'Fallback · F extra', 'Primary · P model'])
    fireEvent.click(button(fill(en['fallback.removeEntry'], { route: 'f/fx' })))
    expect(entryOrder()).toEqual(['Fallback · F model', 'Primary · P model'])
  })

  it('AC-13 offers each entry only its model efforts and flags entries that cannot route', () => {
    const { props } = fixture({ combos: [{ id: 'mixed', name: 'Mixed', entries: [
      { provider: 'f', model: 'fm' }, { provider: 'p', model: 'pm' }, { provider: 'gone', model: 'x' },
    ] }] })
    render(<CombosSection {...props} />)
    fireEvent.click(button(fill(en['combos.editLabel'], { name: 'Mixed' })))
    const effort = within(dialog()).getByLabelText(fill(en['fallback.effortLabel'], { route: 'f/fm' })) as HTMLSelectElement
    expect([...effort.options].map(option => option.value)).toEqual(['', 'low', 'high'])
    expect(within(dialog()).queryByLabelText(fill(en['fallback.effortLabel'], { route: 'p/pm' }))).toBeNull()
    fireEvent.change(effort, { target: { value: 'high' } })
    expect(effort.value).toBe('high')
    fireEvent.change(effort, { target: { value: '' } })
    expect(effort.value).toBe('')
    const rows = entryRows()
    expect(rows.map(row => row.dataset.issue)).toEqual([undefined, undefined, 'provider'])
    expect(within(rows[2]!).getByRole('note').textContent).toBe(en['fallback.issue.provider'])
    expect(rows[2]!.getAttribute('aria-label')).toBe('gone · x')
  })

  it('llm/0004 AC-14 shows the health dot of each checked entry provider on the cards and in the editor', () => {
    const health = new Map([['f', { state: 'done' as const, label: 'Connected' }]])
    const { props } = fixture({ combos: [WORK], health })
    render(<CombosSection {...props} />)
    const chips = within(screen.getByRole('list', { name: fill(en['combos.entriesLabel'], { name: 'Work' }) })).getAllByRole('listitem')
    expect(chips.map(chip => chip.textContent)).toEqual(['Fallback · F model', 'Primary · P model'])
    expect(within(chips[0]!).getByRole('img', { name: 'Connected' }).getAttribute('title')).toBe('Connected')
    expect(within(chips[1]!).queryByRole('img')).toBeNull()
    fireEvent.click(button(fill(en['combos.editLabel'], { name: 'Work' })))
    expect(within(entryRows()[0]!).getByRole('img', { name: 'Connected' })).toBeTruthy()
    expect(within(entryRows()[1]!).queryByRole('img')).toBeNull()
  })

  it('AC-13 saves a new combo, and an edited one in place, with one combos write each', async () => {
    const { props, set } = fixture({ combos: [WORK, { id: 'draft', name: 'Draft', entries: [] }] })
    render(<CombosSection {...props} />)
    expect(screen.getByText(en['combos.noEntries'])).toBeTruthy()
    expect(document.querySelector('[data-settings-row="combo:work"]')).not.toBeNull()
    openNew()
    fireEvent.change(within(dialog()).getByLabelText(en['combos.name']), { target: { value: ' Quick ' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: fill(en['combos.addEntry'], { model: 'P model', provider: 'Primary' }) }))
    fireEvent.click(within(dialog()).getByRole('button', { name: en['combos.save'] }))
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    expect(set).toHaveBeenCalledExactlyOnceWith('combos', [
      WORK, { id: 'draft', name: 'Draft', entries: [] }, { id: 'quick', name: 'Quick', entries: [{ provider: 'p', model: 'pm' }] },
    ])

    fireEvent.click(button(fill(en['combos.editLabel'], { name: 'Work' })))
    const id = within(dialog()).getByLabelText(en['combos.id']) as HTMLInputElement
    expect(id.value).toBe('work')
    fireEvent.change(within(dialog()).getByLabelText(en['combos.name']), { target: { value: 'Work 2' } })
    expect(id.value).toBe('work')
    fireEvent.change(id, { target: { value: 'work-2' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: en['combos.save'] }))
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    expect(set).toHaveBeenCalledTimes(2)
    expect((set.mock.calls[1]![1] as ComboConfig[]).map(combo => combo.id)).toEqual(['work-2', 'draft', 'quick'])
  })

  it('AC-13 keeps the editor open and reports a refused save', async () => {
    const { props, set } = fixture()
    set.mockResolvedValue(false)
    render(<CombosSection {...props} />)
    openNew()
    fireEvent.change(within(dialog()).getByLabelText(en['combos.name']), { target: { value: 'Draft' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: en['combos.save'] }))
    expect((await within(dialog()).findByRole('alert')).textContent).toBe(en['combos.saveFailed'])
    expect(set).toHaveBeenCalledExactlyOnceWith('combos', [{ id: 'draft', name: 'Draft', entries: [] }])
  })

  it('AC-13 refuses a combos write while another is pending', async () => {
    const { props, set, preference } = fixture()
    const pending = Promise.withResolvers<boolean>()
    set.mockReturnValue(pending.promise)
    render(<CombosSection {...props} />)
    const first = preference.setCombos([WORK])
    expect(await preference.setCombos([])).toBe(false)
    pending.resolve(true)
    expect(await first).toBe(true)
    expect(set).toHaveBeenCalledTimes(1)
  })

  it('AC-13 duplicates into a new draft and deletes behind an undo window', async () => {
    const { props, set } = fixture({ combos: [WORK] })
    const { unmount } = render(<CombosSection {...props} />)
    fireEvent.click(button(fill(en['combos.more'], { name: 'Work' })))
    fireEvent.click(screen.getByRole('menuitem', { name: en['combos.duplicate'] }))
    expect(within(dialog()).getByLabelText(en['combos.name'])).toHaveProperty('value', 'Work copy')
    expect(within(dialog()).getByLabelText(en['combos.id'])).toHaveProperty('value', 'work-copy')
    expect(entryOrder()).toEqual(['Fallback · F model', 'Primary · P model'])
    fireEvent.click(within(dialog()).getByRole('button', { name: en['combos.cancel'] }))

    fireEvent.click(button(fill(en['combos.more'], { name: 'Work' })))
    fireEvent.click(screen.getByRole('menuitem', { name: en['combos.delete'] }))
    fireEvent.click(within(dialog()).getByRole('button', { name: en['combos.delete'] }))
    expect(screen.queryByText('Work')).toBeNull()
    expect(screen.getByText(fill(en['combos.deleted'], { name: 'Work' }))).toBeTruthy()
    fireEvent.click(button(en['combos.undo']))
    expect(screen.getByText('Work')).toBeTruthy()
    expect(set).not.toHaveBeenCalled()

    fireEvent.click(button(fill(en['combos.more'], { name: 'Work' })))
    fireEvent.click(screen.getByRole('menuitem', { name: en['combos.delete'] }))
    fireEvent.click(within(dialog()).getByRole('button', { name: en['combos.delete'] }))
    expect(set).not.toHaveBeenCalled()
    unmount()
    await waitFor(() => { expect(set).toHaveBeenCalledExactlyOnceWith('combos', []) })
  })

  it('AC-13 reports a failed delete write in the section', async () => {
    const { props, set } = fixture({ combos: [WORK, { id: 'draft', name: 'Draft', entries: [] }] })
    set.mockResolvedValue(false)
    render(<CombosSection {...props} />)
    const remove = (name: string): void => {
      fireEvent.click(button(fill(en['combos.more'], { name })))
      fireEvent.click(screen.getByRole('menuitem', { name: en['combos.delete'] }))
      fireEvent.click(within(dialog()).getByRole('button', { name: en['combos.delete'] }))
    }
    remove('Work')
    // A second removal writes the first one now.
    remove('Draft')
    expect(await screen.findByText(en['combos.saveFailed'])).toBeTruthy()
    expect(set).toHaveBeenCalledExactlyOnceWith('combos', [{ id: 'draft', name: 'Draft', entries: [] }])
    expect(screen.getByText('Work')).toBeTruthy()
  })

  it('AC-13 lists no models and leaves entries unchecked until the catalog loads', () => {
    const { props } = fixture({ combos: [{ id: 'gone', name: 'Gone', entries: [{ provider: 'gone', model: 'x' }] }], catalog: null })
    render(<CombosSection {...props} />)
    fireEvent.click(button(fill(en['combos.editLabel'], { name: 'Gone' })))
    expect(within(dialog()).getByText(en['combos.noMatches'])).toBeTruthy()
    expect(within(dialog()).queryByRole('note')).toBeNull()
    expect(entryOrder()).toEqual(['gone · x'])
  })

  it('AC-13 locks a read-only or loading form and names entries without a catalog', () => {
    const { props } = fixture({ combos: [{ id: 'gone', name: 'Gone', entries: [{ provider: 'gone', model: 'x' }] }], writable: false, catalog: null })
    render(<CombosSection {...props} />)
    expect(button(en['combos.new']).hasAttribute('disabled')).toBe(true)
    expect(button(fill(en['combos.editLabel'], { name: 'Gone' })).hasAttribute('disabled')).toBe(true)
    expect(screen.getByText('gone · x')).toBeTruthy()
    cleanup()
    const loading = fixture({ loading: true })
    render(<CombosSection {...loading.props} />)
    expect(screen.getByText(en['combos.empty'])).toBeTruthy()
    expect(button(en['combos.new']).hasAttribute('disabled')).toBe(true)
  })
})
