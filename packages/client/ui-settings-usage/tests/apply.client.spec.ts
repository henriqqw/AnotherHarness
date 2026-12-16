/** What the browser half registers, when, and that it all leaves with the fiber (session/0002 AC-9, AC-10). */

import type {} from '@squidharness/squid-client-connection/client'
import { Context } from '@squidharness/cordis'
import { describe, expect, it, vi } from 'vitest'
import { resolveSlotLabel, slotOptionsOf } from '@squidharness/squid-client-ui-slots'
import type { SettingsSearchRow } from '@squidharness/squid-client-ui-settings/client'
import { SlotRegistry } from '@squidharness/squid-client-ui-renderer/client'
import { TestRemote } from '@squidharness/squid-client-test-runtime'
import { LocaleRuntime } from '@squidharness/squid-client-locale/client'
import { apply, inject, NS, type UsageSectionFace } from '../src/client/index.ts'
import { apply as hostApply } from '../src/index.ts'
import type { UsageSummaryRequest } from '@squidharness/squid-session-usage/client'
import { summary } from './summary-fixture.client.ts'

/** @param served - whether the Host serves the `usage` namespace. */
async function bench(served: boolean) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  locale.setLocale('zh')
  ctx.provide('locale', locale)
  const usage = { summary: vi.fn((_request: UsageSummaryRequest) => Promise.resolve({ ok: true, value: summary() })) }
  const llm = { listProviders: vi.fn(() => Promise.resolve({ ok: true, value: [{ id: 'acme', name: 'Acme' }] })) }
  const remote = new TestRemote(ctx, served ? { usage, llm } : { llm })
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({ name: 'root', children: { 'settings.section': { kind: 'list', scope: 'root' } } } as never, () => null)
  return { ctx, slots, usage, llm, remote }
}

/** Resolve registered search rows, which may be a locale-following thunk. */
function resolveSearchRows(
  rows: readonly SettingsSearchRow[] | (() => readonly SettingsSearchRow[]) | undefined,
): readonly SettingsSearchRow[] {
  return typeof rows === 'function' ? rows() : rows ?? []
}

/** The registered section's injected face. */
function faceOf(slots: SlotRegistry): UsageSectionFace {
  const raw = slots.entries('settings.section')[0]!.inject?.()
  return {
    hooks: raw?.hooks as UsageSectionFace['hooks'],
    load: raw?.load as UsageSectionFace['load'],
    setPeriod: raw?.setPeriod as UsageSectionFace['setPeriod'],
    openProvider: raw?.openProvider as UsageSectionFace['openProvider'],
  }
}

describe('ui-settings-usage apply', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('declares the services it uses', () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remote.usage', 'remote.llm'])
  })

  it('registers the section after Agent presets, titled in the active locale, without fetching', async () => {
    const { ctx, slots, usage } = await bench(true)
    await ctx.plugin({ inject: [...inject], apply }).await()

    const entries = slots.entries('settings.section')
    expect(entries).toHaveLength(1)
    expect(entries[0]!.options).toMatchObject({ id: 'usage', order: 30 })
    expect(resolveSlotLabel(entries[0]!.options.label)).toBe('用量')
    expect(entries[0]!.locale).toBe(NS)
    expect(usage.summary).not.toHaveBeenCalled()
    expect(resolveSearchRows(slotOptionsOf('settings.section', entries[0]!).search)).toEqual([
      { anchor: 'activity', label: '活动' },
      { anchor: 'models', label: '模型' },
    ])
  })

  it('AC-21: opens the Models page at a provider card through settingsNavigation, and does nothing without a shell', async () => {
    const { ctx, slots } = await bench(true)
    await ctx.plugin({ inject: [...inject], apply }).await()
    const face = faceOf(slots)
    face.openProvider('acme')
    const open = vi.fn()
    ctx.provide('settingsNavigation', { open })
    face.openProvider('acme')
    expect(open).toHaveBeenCalledWith({ section: 'models', anchor: 'provider:acme' })
    expect(open).toHaveBeenCalledOnce()
  })

  it('stays inactive while the Host does not serve the usage namespace', async () => {
    const { ctx, slots } = await bench(false)
    void ctx.plugin({ inject: [...inject], apply })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(slots.entries('settings.section')).toHaveLength(0)
  })

  it('AC-9: refetches on usage/updated and connection/reset once the section loaded, and stops on teardown', async () => {
    const { ctx, slots, usage, remote } = await bench(true)
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    const face = faceOf(slots)

    remote.emit('usage/updated', [])
    expect(usage.summary).not.toHaveBeenCalled()

    face.load()
    expect(usage.summary).toHaveBeenCalledTimes(1)
    const request = usage.summary.mock.calls[0]?.[0]
    expect(typeof request?.timeZone).toBe('string')
    expect(typeof request?.asOf).toBe('number')
    await vi.waitFor(() => { expect(face.hooks.usageSection.getSnapshot().summary).not.toBeNull() })

    remote.emit('usage/updated', [])
    await vi.waitFor(() => { expect(usage.summary).toHaveBeenCalledTimes(2) })
    await new Promise(resolve => setTimeout(resolve, 0))
    ctx.emit('connection/reset')
    expect(usage.summary).toHaveBeenCalledTimes(3)
    await new Promise(resolve => setTimeout(resolve, 0))
    remote.emit('llm/adapters-updated', [])
    expect(usage.summary).toHaveBeenCalledTimes(4)

    await fiber.dispose()
    expect(slots.entries('settings.section')).toHaveLength(0)
    remote.emit('usage/updated', [])
    expect(usage.summary).toHaveBeenCalledTimes(4)
  })
})
