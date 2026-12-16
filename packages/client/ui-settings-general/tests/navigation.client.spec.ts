// @vitest-environment jsdom
/**
 * The `settingsNavigation` service and the shell ledgers it relies on, inside
 * the assembled web client (spec client/0004 AC-2, AC-3, AC-4, AC-5).
 */
import { describe, expect, vi } from 'vitest'
import type {} from '@squidharness/squid-client-ui-renderer/client'
import type {} from '@squidharness/squid-client-ui-settings/client'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import { createClientTest, type TestClient, webApp } from '@squidharness/squid-client-test-runtime/src/assembly/index.ts'
import type { SettingsRootInjected } from '../src/client/shell-contract.ts'
import type { GeneralSectionInjected } from '../src/client/GeneralSection.tsx'
import type { createSettingsShellStore } from '../src/client/shell-store.ts'

const SELF = '@squidharness/squid-client-ui-settings-general'
const it = createClientTest({ roster: webApp })
/** The whole roster's first boot pays the cold module transform of every plugin package. */
const COLD_BOOT_TIMEOUT_MS = 60_000

type ShellHandle = ReturnType<typeof createSettingsShellStore>

function shellOf(c: TestClient) {
  const entry = c.ctx.slots.entries('sidebar.settings')[0]!
  return {
    injected: (entry.inject as () => SettingsRootInjected)(),
    store: (entry.store as ShellHandle).create(),
  }
}

describe('settingsNavigation', () => {
  it('AC-5 opens Settings on Models with the provider card as the pending anchor', async ({ start }) => {
    const c = await start()
    const { store } = shellOf(c)
    c.ctx.settingsNavigation.open({ section: 'models', anchor: 'provider:openai' })
    expect(store.getSnapshot()).toMatchObject({ open: true, request: { section: 'models', anchor: 'provider:openai' } })
    store.actions.consumeRequest()
    store.actions.show({ section: 'models', anchor: 'provider:openai' })
    expect(store.getSnapshot()).toMatchObject({ activeId: 'models', anchor: 'provider:openai', request: undefined })
    store.actions.clearAnchor()
    expect(store.getSnapshot().anchor).toBeUndefined()
    store.actions.close()
    expect(store.getSnapshot()).toMatchObject({ open: false, activeId: undefined, anchor: undefined })
  }, COLD_BOOT_TIMEOUT_MS)

  it('does nothing while no shell is mounted', async ({ start }) => {
    const c = await start()
    const navigation = c.ctx.settingsNavigation
    await c.unload(SELF)
    await c.flush()
    expect(() => { navigation.open({ section: 'models' }) }).not.toThrow()
  }, COLD_BOOT_TIMEOUT_MS)
})

describe('shell ledgers', () => {
  it('AC-2 projects every product page into its nav group', async ({ start }) => {
    const c = await start()
    const rows = shellOf(c).injected.hooks.sections.getSnapshot()
    expect(Object.fromEntries(rows.map(row => [row.id, row.group]))).toEqual({
      general: 'general', models: 'ai', plugins: 'extensions', connectors: 'extensions', 'agent-presets': 'ai', skills: 'ai', usage: 'data',
    })
  }, COLD_BOOT_TIMEOUT_MS)

  it('AC-3 follows each page\'s attention source without re-registering it', async ({ start }) => {
    const c = await start()
    const { attention } = shellOf(c).injected.hooks
    const problem = createSnapshotStore(false)
    const listener = vi.fn()
    const off = attention.subscribe(listener)
    const first = attention.getSnapshot()
    expect(first.size).toBe(0)
    const dispose = c.ctx.slots.register({ name: 'settings.section', id: 'probe', group: 'ai', attention: problem }, () => null)
    await Promise.resolve()
    expect(listener).toHaveBeenCalled()
    expect(attention.getSnapshot()).toBe(first)
    listener.mockClear()
    problem.set(true)
    expect(listener).toHaveBeenCalled()
    const flagged = attention.getSnapshot()
    expect([...flagged]).toEqual(['probe'])
    expect(attention.getSnapshot()).toBe(flagged)
    problem.set(false)
    expect(attention.getSnapshot().size).toBe(0)
    // A second subscriber leaving lets go of the bound source too.
    const other = vi.fn()
    attention.subscribe(other)()
    problem.set(true)
    problem.set(false)
    expect(other).not.toHaveBeenCalled()
    dispose()
    await Promise.resolve()
    listener.mockClear()
    problem.set(true)
    expect(listener).not.toHaveBeenCalled()
    problem.set(false)
    off()
    listener.mockClear()
    problem.set(true)
    expect(listener).not.toHaveBeenCalled()
  }, COLD_BOOT_TIMEOUT_MS)

  it('AC-4 indexes page labels, page rows, and General rows in the active locale', async ({ start }) => {
    const c = await start()
    const { searchIndex } = shellOf(c).injected
    const dispose = c.ctx.slots.register({
      name: 'settings.section', id: 'probe', order: 50, group: 'data', label: 'Probe',
      search: () => [{ anchor: 'probe-row', label: 'Probe row', keywords: ['sonde'] }, { anchor: 'bare', label: 'Bare' }],
    }, () => null)
    const index = searchIndex()
    expect(index).toContainEqual({ section: 'probe', page: 'Probe', label: 'Probe', keywords: [] })
    expect(index).toContainEqual({ section: 'probe', page: 'Probe', anchor: 'probe-row', label: 'Probe row', keywords: ['sonde'] })
    expect(index).toContainEqual({ section: 'probe', page: 'Probe', anchor: 'bare', label: 'Bare', keywords: [] })
    expect(index).toContainEqual({ section: 'general', page: 'General', anchor: 'developer-tools', label: 'Show coding view', keywords: [] })
    expect(index).toContainEqual({ section: 'general', page: 'General', anchor: 'current-version', label: 'Version', keywords: [] })
    dispose()
    // A registration without a label is found by its id.
    const unlabeled = c.ctx.slots.register({ name: 'settings.section', id: 'unlabeled', group: 'data' }, () => null)
    expect(searchIndex()).toContainEqual({ section: 'unlabeled', page: 'unlabeled', label: 'unlabeled', keywords: [] })
    unlabeled()
  }, COLD_BOOT_TIMEOUT_MS)

  it('AC-18 lists the General rows in ledger order with their sections', async ({ start }) => {
    const c = await start()
    const general = c.ctx.slots.entries('settings.section').find(entry => entry.options.id === 'general')!
    const items = (general.inject as unknown as () => GeneralSectionInjected)().hooks.items
    const rows = items.getSnapshot()
    expect(rows).toContainEqual({ id: 'developer-tools', section: 'about' })
    expect(rows).toContainEqual({ id: 'current-version', section: 'about' })
    expect(items.getSnapshot()).toBe(rows)
    const listener = vi.fn()
    const off = items.subscribe(listener)
    const dispose = c.ctx.slots.register({ name: 'settings.general.item', id: 'probe-row', order: 1_000 }, () => null)
    await Promise.resolve()
    expect(listener).toHaveBeenCalled()
    expect(items.getSnapshot().at(-1)).toEqual({ id: 'probe-row', section: undefined })
    dispose()
    off()
  }, COLD_BOOT_TIMEOUT_MS)
})

describe('Settings shortcut', () => {
  it('AC-6 defaults to Mod+Comma on Windows and Linux and Mod+Alt+Comma in macOS browsers', async ({ start }) => {
    const c = await start()
    const register = vi.spyOn(c.ctx.shortcuts, 'register')
    await c.reload(SELF)
    await c.flush()
    const command = register.mock.calls.map(call => call[0]).find(definition => definition.id === 'settings.open')!
    expect(command.defaults).toEqual({
      'desktop:macos': { code: 'Comma', modifiers: ['primary'] },
      'desktop:windows': { code: 'Comma', modifiers: ['primary'] },
      'desktop:linux': { code: 'Comma', modifiers: ['primary'] },
      'web:macos': { code: 'Comma', modifiers: ['primary', 'alt'] },
      'web:windows': { code: 'Comma', modifiers: ['primary'] },
      'web:linux': { code: 'Comma', modifiers: ['primary'] },
    })
  }, COLD_BOOT_TIMEOUT_MS)
})
