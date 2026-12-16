/** What the browser half registers, when, and that it all leaves with the fiber (specs/client/0015 AC-7, AC-10). */

import type {} from '@squidharness/squid-client-connection/client'
import { Context } from '@squidharness/cordis'
import { describe, expect, it, vi } from 'vitest'
import { resolveSlotLabel, slotOptionsOf } from '@squidharness/squid-client-ui-slots'
import type { SettingsSearchRow } from '@squidharness/squid-client-ui-settings/client'
import { SlotRegistry } from '@squidharness/squid-client-ui-renderer/client'
import { TestRemote } from '@squidharness/squid-client-test-runtime'
import { LocaleRuntime } from '@squidharness/squid-client-locale/client'
import type { GitHubBrowserLoginEvent, GitHubConnectorStatus } from '@squidharness/squid-api-github-connector/client'
import { apply, inject, NS, type GitHubConnectorFace } from '../src/client/index.ts'
import { apply as hostApply } from '../src/index.ts'

const SIGNED_OUT: GitHubConnectorStatus = { cli: 'available', version: '2.0.0', account: null, loginScopes: ['repo'] }

/** @param served - whether the Host serves the `githubConnector` namespace. */
async function bench(served: boolean) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  locale.setLocale('zh')
  ctx.provide('locale', locale)
  const githubConnector = {
    status: vi.fn(() => Promise.resolve({ ok: true, value: SIGNED_OUT })),
    connectWithToken: vi.fn((_token: string) => Promise.resolve({ ok: true, value: SIGNED_OUT })),
    disconnect: vi.fn(() => Promise.resolve({ ok: true, value: SIGNED_OUT })),
    beginBrowserLogin: vi.fn(async function* (signal: AbortSignal): AsyncGenerator<GitHubBrowserLoginEvent> {
      yield { kind: 'code', code: 'ABCD-1234', url: 'https://github.com/login/device' }
      await new Promise((resolve) => { signal.addEventListener('abort', resolve) })
    }),
  }
  const remote = new TestRemote(ctx, served ? { githubConnector } : {})
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({
    name: 'root',
    children: { 'settings.section': { kind: 'list', scope: 'root' }, 'plugins.item': { kind: 'list', scope: 'root' } },
  } as never, () => null)
  return { ctx, slots, githubConnector, remote }
}

/** Resolve registered search rows, which may be a locale-following thunk. */
function resolveSearchRows(
  rows: readonly SettingsSearchRow[] | (() => readonly SettingsSearchRow[]) | undefined,
): readonly SettingsSearchRow[] {
  return typeof rows === 'function' ? rows() : rows ?? []
}

/** A registered entry's injected face. */
function faceOf(slots: SlotRegistry, slot: 'settings.section' | 'plugins.item'): GitHubConnectorFace {
  const raw = slots.entries(slot)[0]!.inject?.()
  return {
    hooks: raw?.hooks as GitHubConnectorFace['hooks'],
    load: raw?.load as GitHubConnectorFace['load'],
    connect: raw?.connect as GitHubConnectorFace['connect'],
    cancelLogin: raw?.cancelLogin as GitHubConnectorFace['cancelLogin'],
    saveToken: raw?.saveToken as GitHubConnectorFace['saveToken'],
    disconnect: raw?.disconnect as GitHubConnectorFace['disconnect'],
  }
}

describe('ui-settings-connectors apply', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('declares the services it uses', () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remote.githubConnector'])
  })

  it('AC-7: registers Connectors after Plugins and the GitHub plugin entry, in the active locale, without reading the Host', async () => {
    const { ctx, slots, githubConnector } = await bench(true)
    await ctx.plugin({ inject: [...inject], apply }).await()

    const [section] = slots.entries('settings.section')
    expect(section!.options).toMatchObject({ id: 'connectors', order: 16 })
    expect(slotOptionsOf('settings.section', section!).group).toBe('extensions')
    expect(resolveSlotLabel(section!.options.label)).toBe('连接器')
    expect(section!.locale).toBe(NS)
    const [row] = resolveSearchRows(slotOptionsOf('settings.section', section!).search)
    expect(row).toMatchObject({ anchor: 'github', label: 'GitHub' })
    expect(row!.keywords).toEqual(expect.arrayContaining(['github', 'git', 'token', '连接器']))

    const [item] = slots.entries('plugins.item')
    expect(item!.options).toMatchObject({ id: 'github', order: 50 })
    expect(resolveSlotLabel(item!.options.label)).toBe('GitHub')
    expect(item!.locale).toBe(NS)
    expect(faceOf(slots, 'plugins.item').hooks.githubConnector).toBe(faceOf(slots, 'settings.section').hooks.githubConnector)

    expect(githubConnector.status).not.toHaveBeenCalled()
  })

  it('stays inactive while the Host does not serve the githubConnector namespace', async () => {
    const { ctx, slots } = await bench(false)
    void ctx.plugin({ inject: [...inject], apply })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(slots.entries('settings.section')).toHaveLength(0)
    expect(slots.entries('plugins.item')).toHaveLength(0)
  })

  it('routes every action through the githubConnector namespace', async () => {
    const { ctx, slots, githubConnector } = await bench(true)
    await ctx.plugin({ inject: [...inject], apply }).await()
    const face = faceOf(slots, 'settings.section')

    await expect(face.saveToken('placeholder-token')).resolves.toBe(true)
    expect(githubConnector.connectWithToken).toHaveBeenCalledWith('placeholder-token')
    face.disconnect()
    expect(githubConnector.disconnect).toHaveBeenCalledOnce()
    face.connect()
    await vi.waitFor(() => { expect(face.hooks.githubConnector.getSnapshot().login).toMatchObject({ phase: 'code', code: 'ABCD-1234' }) })
    const signal = githubConnector.beginBrowserLogin.mock.calls[0]![0]
    face.cancelLogin()
    expect(signal.aborted).toBe(true)
    expect(face.hooks.githubConnector.getSnapshot().login).toEqual({ phase: 'idle' })
  })

  it('AC-10: rereads on github-connector/changed and connection/reset once loaded, and stops on teardown', async () => {
    const { ctx, slots, githubConnector, remote } = await bench(true)
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    const face = faceOf(slots, 'settings.section')

    remote.emit('github-connector/changed', [])
    expect(githubConnector.status).not.toHaveBeenCalled()

    face.load()
    expect(githubConnector.status).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => { expect(face.hooks.githubConnector.getSnapshot().status).toEqual(SIGNED_OUT) })

    remote.emit('github-connector/changed', [])
    await vi.waitFor(() => { expect(githubConnector.status).toHaveBeenCalledTimes(2) })
    await vi.waitFor(() => { expect(face.hooks.githubConnector.getSnapshot().loading).toBe(false) })
    ctx.emit('connection/reset')
    expect(githubConnector.status).toHaveBeenCalledTimes(3)

    await fiber.dispose()
    expect(slots.entries('settings.section')).toHaveLength(0)
    expect(slots.entries('plugins.item')).toHaveLength(0)
    remote.emit('github-connector/changed', [])
    expect(githubConnector.status).toHaveBeenCalledTimes(3)
  })
})
