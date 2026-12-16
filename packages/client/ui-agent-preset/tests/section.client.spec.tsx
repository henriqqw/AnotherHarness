// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector } from '@squidharness/squid-client-test-runtime'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import { Modal } from '@squidharness/squid-client-ui-primitives'
import { AgentPresetSection, type AgentPresetSectionProps } from '../src/client/AgentPresetSection.tsx'
import type { AgentPresetSectionState } from '../src/client/section-store.ts'
import { en } from '../src/client/locales.ts'
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })
const translations: ReadonlyMap<string, string> = new Map(Object.entries(en))
function unusedHook(): never {
  throw new Error('This section does not read global slot sources')
}
function view(partial: Partial<AgentPresetSectionState> = {}, startCreatorDraft?: () => void, outerClose?: () => void, enabled = true) {
  const developerTools = createSnapshotStore(enabled)
  const store = createSnapshotStore<AgentPresetSectionState>({ status: 'ready', error: null,
    saving: false, rows: [{ id: 'standard', isDefault: true }, { id: 'mine', name: 'Mine', isDefault: false }],
    view: null, ...partial })
  const actions = { load: vi.fn(async () => {}), view: vi.fn(async () => {}), closeView: vi.fn(), makeDefault: vi.fn(async () => {}),
    close: vi.fn() }
  const props: AgentPresetSectionProps = { ...actions,
    ...(startCreatorDraft === undefined ? {} : { startCreatorDraft }),
    usePanelInfo: unusedHook, useSessions: unusedHook, useSessionStatus: unusedHook, useSessionRetainInfo: unusedHook,
    useWorkspaces: unusedHook, useResource: unusedHook,
    useAgentPresetSection: bindSnapshotSelector(store),
    useDeveloperTools: bindSnapshotSelector(developerTools),
    t: (key, params?: Record<string, unknown>) => Object.entries(params ?? {})
      .reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), translations.get(key) ?? key) }
  render(outerClose === undefined ? <AgentPresetSection {...props} />
    : <Modal open onClose={outerClose} title="Settings" closeLabel="Close"><AgentPresetSection {...props} /></Modal>)
  return { ...actions, store, developerTools }
}
function rowFor(id: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-agent-preset-id="${id}"]`)
  if (row === null) throw new Error(`no card for ${id}`)
  return row
}
it.each([false, true])('offers Standard, Creator and custom defaults with Coding Tools %s', (enabled) => {
  const actions = view({ rows: [
    { id: 'standard', isDefault: false }, { id: 'ptc', isDefault: false },
    { id: 'minimal', isDefault: true }, { id: 'cordis', isDefault: false },
    { id: 'mine', name: 'Mine', isDefault: false },
  ] }, vi.fn(), undefined, enabled)
  expect(screen.queryByRole('button', { name: `${en.use}: ${en.presetPtcName}` }) !== null).toBe(enabled)
  expect(screen.queryByRole('button', { name: `${en.inUse}: ${en.presetMinimalName}` }) !== null).toBe(enabled)
  for (const [id, name] of [['standard', en.presetStandardName], ['cordis', en.presetCordisName], ['mine', 'Mine']]) {
    const button = screen.getByRole<HTMLButtonElement>('button', { name: `${en.use}: ${name}` })
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    expect(actions.makeDefault).toHaveBeenLastCalledWith(id)
  }
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.newPreset }).disabled).toBe(false)
})
it('updates visible settings choices without writing defaults from the renderer', () => {
  const actions = view({ rows: [
    { id: 'standard', isDefault: false }, { id: 'ptc', isDefault: false },
    { id: 'minimal', isDefault: true }, { id: 'cordis', isDefault: false },
  ] })
  const rows = actions.store.getSnapshot().rows
  act(() => { actions.developerTools.set(false) })
  expect(document.querySelector('[data-agent-preset-id="ptc"]')).toBeNull()
  expect(document.querySelector('[data-agent-preset-id="minimal"]')).toBeNull()
  expect(rowFor('standard')).toBeTruthy()
  expect(rowFor('cordis')).toBeTruthy()
  expect(actions.makeDefault).not.toHaveBeenCalled()
  expect(actions.store.getSnapshot().rows).toBe(rows)
  act(() => { actions.developerTools.set(true) })
  expect(screen.getByRole('button', { name: `${en.inUse}: ${en.presetMinimalName}` })).toBeTruthy()
  expect(rowFor('ptc')).toBeTruthy()
})
it.each(['ptc', 'minimal'])('keeps a named custom %s override selectable with Coding Tools off', (id) => {
  const actions = view({ rows: [{ id, name: 'My mode', isDefault: false }] }, undefined, undefined, false)
  fireEvent.click(screen.getByRole('button', { name: `${en.use}: My mode` }))
  expect(actions.makeDefault).toHaveBeenCalledWith(id)
})
it('reads the roster once and sets a default from the card body', async () => {
  const actions = view()
  expect(screen.queryByRole('switch')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: `${en.use}: Mine` }))
  expect(actions.makeDefault).toHaveBeenCalledWith('mine')
  await waitFor(() =>{  expect(actions.load).toHaveBeenCalledOnce() })
  expect(screen.queryByRole('button', { name: /^Edit plugins/ })).toBeNull()
})
it('AC-20 marks the new-task default on its Use control and shows no badge on a healthy card', () => {
  view()
  const standard = rowFor('standard')
  const inUse = within(standard).getByRole<HTMLButtonElement>('button', { name: `${en.inUse}: ${en.presetStandardName}` })
  expect(inUse.getAttribute('aria-pressed')).toBe('true')
  expect(inUse.disabled).toBe(true)
  expect(within(standard).queryByText(en.builtInGroup)).toBeNull()
  expect(within(rowFor('mine')).queryByText(en.customGroup)).toBeNull()
  expect(document.querySelectorAll('[data-settings-row="preset:standard"], [data-settings-row="preset:mine"]')).toHaveLength(2)
})
it('AC-20 shows each title in full, wrapped rather than truncated, with at most one badge', () => {
  const long = 'A very long custom preset title that keeps going well past the width of one settings card'
  view({ rows: [{ id: 'broken', name: long, isDefault: false, broken: 'Missing plugin' }] })
  const card = rowFor('broken')
  expect(within(card).getByText(long).getAttribute('title')).toBeNull()
  expect(card.querySelectorAll('[class*="badge"]')).toHaveLength(1)
  expect(within(card).getByText(en.brokenBadge)).toBeTruthy()
})
it('omits an empty built-in group instead of leaving a heading behind', () => {
  view({ rows: [{ id: 'mine', name: 'Mine', isDefault: true }] })
  expect(screen.queryByRole('heading', { name: en.builtInGroup })).toBeNull()
  expect(screen.getByRole('heading', { name: en.customGroup })).toBeTruthy()
})
it.each([[true, en.customEmptyDescription], [false, en.customEmptyNoCreator]] as const)(
  'AC-7 keeps the custom section with an empty state while the roster has none (Creator: %s)', (creator, description) => {
    view({ rows: [{ id: 'cordis', isDefault: true }] }, creator ? vi.fn() : undefined)
    const group = screen.getByRole('heading', { name: en.customGroup }).closest('section')!
    expect(within(group).queryByRole('list')).toBeNull()
    const empty = group.querySelector('[data-empty-state]')!
    expect(within(empty as HTMLElement).getByText(en.customEmpty)).toBeTruthy()
    expect(within(empty as HTMLElement).getByText(description)).toBeTruthy()
  })
it('AC-7 renders the page anatomy: title, description, and the primary action at the top', () => {
  view({ rows: [{ id: 'cordis', isDefault: true }] }, vi.fn())
  const page = document.querySelector('[data-settings-page]')!
  const header = page.querySelector('header')!
  expect(within(header).getByRole('heading', { name: en.nav })).toBeTruthy()
  expect(within(header).getByText(en.sectionIntro)).toBeTruthy()
  expect(within(header).getByRole('button', { name: en.newPreset })).toBeTruthy()
})
it('AC-20 starts a Creator-mode task from "+ New preset" and closes the settings dialog', () => {
  const launch = vi.fn()
  const actions = view({ rows: [{ id: 'cordis', isDefault: true }] }, launch)
  fireEvent.click(screen.getByRole('button', { name: en.newPreset }))
  expect(launch).toHaveBeenCalledExactlyOnceWith(undefined)
  expect(actions.close).toHaveBeenCalledOnce()
})
it('offers no Creator entry without the conversation flow or the cordis preset', () => {
  view({ rows: [{ id: 'cordis', isDefault: true }] })
  expect(screen.queryByRole('button', { name: en.newPreset })).toBeNull()
  cleanup()
  view({}, vi.fn())
  expect(screen.queryByRole('button', { name: en.newPreset })).toBeNull()
})
it('disables the Creator entry while a default is being saved', () => {
  const launch = vi.fn()
  view({ saving: true, rows: [{ id: 'cordis', isDefault: true }] }, launch)
  const button = screen.getByRole<HTMLButtonElement>('button', { name: en.newPreset })
  expect(button.disabled).toBe(true)
  fireEvent.click(button)
  expect(launch).not.toHaveBeenCalled()
})
function menuItems(id: string, name: string): string[] {
  fireEvent.click(within(rowFor(id)).getByRole('button', { name: `${en.moreActions}: ${name}` }))
  const items = screen.getAllByRole('menuitem').map(item => item.textContent ?? '')
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  return items
}
function choose(id: string, name: string, label: string): void {
  fireEvent.click(within(rowFor(id)).getByRole('button', { name: `${en.moreActions}: ${name}` }))
  fireEvent.click(screen.getByRole('menuitem', { name: label }))
}
it('AC-20 offers Duplicate and View configuration for a built-in preset, and Duplicate and Edit for a custom one', () => {
  view({ rows: [{ id: 'cordis', isDefault: true }, { id: 'mine', name: 'Mine', isDefault: false }] }, vi.fn())
  expect(menuItems('cordis', en.presetCordisName)).toEqual([en.duplicate, en.view])
  expect(menuItems('mine', 'Mine')).toEqual([en.duplicate, en.edit, en.view])
})
it('AC-20 offers only View configuration while the Creator flow is unavailable', () => {
  view({ rows: [{ id: 'standard', isDefault: true }, { id: 'mine', name: 'Mine', isDefault: false }] })
  expect(menuItems('standard', en.presetStandardName)).toEqual([en.view])
  expect(menuItems('mine', 'Mine')).toEqual([en.view])
})
it.each([
  ['duplicate', 'cordis', en.presetCordisName, en.duplicate, en.duplicateRequest],
  ['edit', 'mine', 'Mine', en.edit, en.editRequest],
] as const)('AC-20 %s opens a Creator draft holding a localized request that names the preset', (_action, id, name, label, template) => {
  const launch = vi.fn()
  const actions = view({ rows: [{ id: 'cordis', isDefault: true }, { id: 'mine', name: 'Mine', isDefault: false }] }, launch)
  choose(id, name, label)
  expect(launch).toHaveBeenCalledExactlyOnceWith(template.replace('{name}', name).replace('{id}', id))
  expect(actions.close).toHaveBeenCalledOnce()
  expect(actions.makeDefault).not.toHaveBeenCalled()
})
it('reads a declared composition read-only from every card, broken ones included', () => {
  const actions = view({ rows: [{ id: 'standard', isDefault: true }, { id: 'broken', isDefault: false, broken: 'Missing plugin' }] })
  expect(screen.queryByRole('dialog')).toBeNull()
  choose('standard', en.presetStandardName, en.view)
  expect(actions.view).toHaveBeenCalledWith('standard')
  choose('broken', 'broken', en.view)
  expect(actions.view).toHaveBeenLastCalledWith('broken')
  expect(actions.makeDefault).not.toHaveBeenCalled()
})
it('shows the open composition under the preset display name, without copy, and closes it from the footer', () => {
  const actions = view({ view: { id: 'standard', title: 'standard', content: '- id: tool-fs\n  name: fs\n' } })
  const dialog = screen.getByRole('dialog', { name: `${en.view} · ${en.presetStandardName}` })
  expect(dialog.querySelector('pre')?.textContent).toBe('- id: tool-fs\n  name: fs\n')
  expect(within(dialog).queryByRole('textbox')).toBeNull()
  expect(dialog.querySelectorAll('p')).toHaveLength(0)
  fireEvent.click(within(dialog).getAllByRole('button', { name: en.close }).at(-1)!)
  expect(actions.closeView).toHaveBeenCalledOnce()
  cleanup()
  view({ view: { id: 'gone', title: 'Gone', content: '[]\n' } })
  expect(screen.getByRole('dialog', { name: `${en.view} · Gone` })).toBeTruthy()
})
it('keeps Escape inside the composition viewer when Settings is also open', () => {
  const closeSettings = vi.fn()
  const actions = view({}, undefined, closeSettings)
  const trigger = within(rowFor('standard')).getByRole('button', { name: `${en.moreActions}: ${en.presetStandardName}` })
  choose('standard', en.presetStandardName, en.view)
  act(() => { actions.store.set({ ...actions.store.getSnapshot(), view: { id: 'standard', title: 'standard', content: '[]\n' } }) })
  const dialog = screen.getByRole('dialog', { name: `${en.view} · ${en.presetStandardName}` })
  const [header, footer] = within(dialog).getAllByRole('button', { name: en.close })
  expect(document.activeElement).toBe(footer)
  fireEvent.keyDown(footer!, { key: 'Tab' })
  expect(document.activeElement).toBe(header)
  fireEvent.keyDown(header!, { key: 'Tab', shiftKey: true })
  expect(document.activeElement).toBe(footer)
  fireEvent.keyDown(footer!, { key: 'Escape' })
  expect(actions.closeView).toHaveBeenCalledOnce()
  expect(closeSettings).not.toHaveBeenCalled()
  expect(actions.close).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(trigger)
})
it('clears an open viewer when the settings section unmounts', () => {
  const actions = view({ view: { id: 'standard', title: 'standard', content: '[]\n' } })
  cleanup()
  expect(actions.closeView).toHaveBeenCalledOnce()
})
it('shows roster errors without hiding the roster', () => {
  const actions = view({ error: 'Roster stale', rows: [
    { id: 'broken', isDefault: false, broken: 'Missing plugin' },
    { id: 'mine', name: 'Mine', isDefault: false },
  ] })
  expect(screen.getAllByRole('alert').map(node => node.textContent)).toEqual(['Roster stale', 'Missing plugin'])
  fireEvent.click(screen.getByRole('button', { name: `${en.use}: Mine` }))
  expect(actions.makeDefault).toHaveBeenCalledWith('mine')
})
it('offers no Use control on a broken card and states its reason', () => {
  const actions = view({ rows: [{ id: 'broken', isDefault: false, broken: 'Missing plugin' }] })
  expect(within(rowFor('broken')).queryByRole('button', { name: `${en.use}: broken` })).toBeNull()
  expect(within(rowFor('broken')).getByRole('alert').textContent).toBe('Missing plugin')
  expect(actions.makeDefault).not.toHaveBeenCalled()
})
it.each([
  ['standard', en.presetStandardName, 'How it works', 'Fix a bug'],
  ['ptc', en.presetPtcName, 'How tools are called', 'Check a set of configuration files'],
  ['minimal', en.presetMinimalName, 'What is included', 'Compare performance on a small bug fix'],
  ['cordis', en.presetCordisName, 'What you can create', 'Add a UI'],
])('opens both help sections for %s without changing the default', (id, name, heading, exampleTitle) => {
  const actions = view({ rows: [{ id, isDefault: false }] })
  const trigger = within(rowFor(id)).getByRole('button', { name: `${en.modeExplanation}: ${name}` })
  trigger.focus()
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name })
  expect(within(dialog).getByRole('heading', { name: heading })).toBeTruthy()
  const usage = within(dialog).getByRole('tab', { name: en.howToUse })
  fireEvent.click(usage)
  expect(usage.getAttribute('aria-selected')).toBe('true')
  expect(within(dialog).getByRole('heading', { name: exampleTitle })).toBeTruthy()
  expect(within(dialog).getAllByText(en.guideExampleTask).length).toBeGreaterThan(0)
  fireEvent.click(within(dialog).getByRole('tab', { name: en.modeExplanation }))
  expect(within(dialog).getByRole('heading', { name: heading })).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: en.close }))
  expect(document.activeElement).toBe(trigger)
  fireEvent.click(within(rowFor(id)).getByRole('button', { name: `${en.howToUse}: ${name}` }))
  expect(within(screen.getByRole('dialog')).getByRole('tab', { name: en.howToUse }).getAttribute('aria-selected')).toBe('true')
  expect(actions.makeDefault).not.toHaveBeenCalled()
})
it('keeps keyboard focus in help and dismisses only the reader on Escape', () => {
  const closeSettings = vi.fn()
  const actions = view({}, undefined, closeSettings)
  const trigger = within(rowFor('standard')).getByRole('button', { name: `${en.modeExplanation}: ${en.presetStandardName}` })
  trigger.focus()
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name: en.presetStandardName })
  const details = within(dialog).getByRole('tab', { name: en.modeExplanation })
  const panel = within(dialog).getByRole('tabpanel', { name: en.modeExplanation })
  const close = within(dialog).getByRole('button', { name: en.close })
  expect(document.activeElement).toBe(details)
  expect(fireEvent.keyDown(details, { key: 'Tab' })).toBe(true)
  panel.focus()
  fireEvent.keyDown(panel, { key: 'Tab' })
  expect(document.activeElement).toBe(close)
  fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })
  expect(document.activeElement).toBe(panel)
  fireEvent.keyDown(panel, { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: en.presetStandardName })).toBeNull()
  expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
  expect(document.activeElement).toBe(trigger)
  expect(closeSettings).not.toHaveBeenCalled()
  expect(actions.close).not.toHaveBeenCalled()
})
it('connects keyboard selection to the visible guide panel', () => {
  view()
  fireEvent.click(within(rowFor('standard')).getByRole('button', { name: `${en.modeExplanation}: ${en.presetStandardName}` }))
  const dialog = screen.getByRole('dialog')
  const details = within(dialog).getByRole('tab', { name: en.modeExplanation })
  const usage = within(dialog).getByRole('tab', { name: en.howToUse })
  expect(details.tabIndex).toBe(0)
  expect(usage.tabIndex).toBe(-1)
  fireEvent.keyDown(details, { key: 'ArrowRight' })
  const panel = within(dialog).getByRole('tabpanel', { name: en.howToUse })
  expect(panel.id).toBe(usage.getAttribute('aria-controls'))
  expect(document.activeElement).toBe(usage)
  expect(usage.getAttribute('aria-selected')).toBe('true')
  expect(details.tabIndex).toBe(-1)
  expect(usage.tabIndex).toBe(0)
  expect(within(dialog).queryByRole('tabpanel', { name: en.modeExplanation })).toBeNull()
})
it('does not attach built-in claims to named or unknown presets', () => {
  view({ rows: [{ id: 'ptc', name: 'My PTC', isDefault: false }, { id: 'third-party', isDefault: false }] })
  expect(screen.queryByRole('button', { name: new RegExp(en.modeExplanation) })).toBeNull()
  expect(screen.queryByRole('button', { name: new RegExp(en.howToUse) })).toBeNull()
})
it('leaves help usable while a default is being saved', () => {
  const actions = view({ saving: true })
  fireEvent.click(within(rowFor('standard')).getByRole('button', { name: `${en.howToUse}: ${en.presetStandardName}` }))
  expect(screen.getByRole('dialog', { name: en.presetStandardName })).toBeTruthy()
  expect(actions.makeDefault).not.toHaveBeenCalled()
})
it('closes help even when the browser reports no previously focused element', () => {
  const descriptor: TypedPropertyDescriptor<Element | null> = Object.getOwnPropertyDescriptor(Document.prototype, 'activeElement')!
  const readActiveElement = descriptor.get!.bind(document)
  // Only the initial unfocused body is absent; modal controls must observe subsequent focus.
  const activeElement = vi.spyOn(document, 'activeElement', 'get').mockImplementation(() => {
    const focused = readActiveElement()
    return focused === document.body ? null : focused
  })
  try {
    view()
    fireEvent.click(within(rowFor('standard')).getByRole('button', { name: `${en.modeExplanation}: ${en.presetStandardName}` }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.close }))
    expect(screen.queryByRole('dialog')).toBeNull()
  } finally {
    activeElement.mockRestore()
  }
})
it('AC-20 shows the whole description and sets the new-task default with Use', () => {
  const actions = view({ rows: [{ id: 'mine', name: 'Mine', isDefault: false, description: 'Preset description' }] })
  expect(screen.getByText('Preset description')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: `${en.use}: Mine` }))
  expect(actions.makeDefault).toHaveBeenCalledWith('mine')
})
