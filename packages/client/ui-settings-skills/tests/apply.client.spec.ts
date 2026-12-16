/** What the browser half registers, when it reads again, and that it all leaves with the fiber. */
import { Context } from '@squidharness/cordis'
import { describe, expect, it, vi } from 'vitest'
import { resolveSlotLabel } from '@squidharness/squid-client-ui-slots'
import { SlotRegistry } from '@squidharness/squid-client-ui-renderer/client'
import { TestRemote } from '@squidharness/squid-client-test-runtime'
import { LocaleRuntime } from '@squidharness/squid-client-locale/client'
import { apply, inject, NS, type SkillsSectionInjected } from '../src/client/index.ts'
import { SkillsSection } from '../src/client/SkillsSection.tsx'
import { apply as hostApply } from '../src/index.ts'
import { installedSkill, sourceView } from './data.client.ts'

async function bench() {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  locale.setLocale('zh')
  ctx.provide('locale', locale)
  const skillCatalog = {
    sources: vi.fn(() => Promise.resolve({ ok: true, value: [sourceView('team')] })),
    installed: vi.fn(() => Promise.resolve({ ok: true, value: [installedSkill('pdf-tools')] })),
  }
  const remote = new TestRemote(ctx, { skillCatalog })
  const slots = ctx.get('slots') as SlotRegistry
  return { ctx, slots, remote, skillCatalog }
}

/** The settings shell's section slot, as its owner declares it. */
function declareRoot(slots: SlotRegistry): () => void {
  return slots.register({ name: 'root', children: { 'settings.section': { kind: 'list', scope: 'root' } } } as never, () => null)
}

function face(slots: SlotRegistry): SkillsSectionInjected {
  return (slots.entries('settings.section')[0]!.inject!() as object) as SkillsSectionInjected
}

describe('ui-settings-skills apply', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('declares the services it uses, including the namespace the section needs', () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remote.skillCatalog'])
  })

  it('registers the Skills section after Agent presets, titled in the active locale', async () => {
    const { ctx, slots } = await bench()
    declareRoot(slots)

    await ctx.plugin({ inject: [...inject], apply }).await()

    const entry = slots.entries('settings.section')[0]!
    expect(entry.component).toBe(SkillsSection)
    expect(entry.options).toMatchObject({ id: 'skills', order: 25 })
    expect(resolveSlotLabel(entry.options.label)).toBe('技能')
    expect(entry.locale).toBe(NS)
    expect(Object.keys(face(slots).hooks)).toEqual(['skillsSection'])
  })

  it('reads again on skill-catalog/changed and on a reconnect, once the section has been opened', async () => {
    const { ctx, slots, remote, skillCatalog } = await bench()
    declareRoot(slots)
    await ctx.plugin({ inject: [...inject], apply }).await()

    remote.emit('skill-catalog/changed', [])
    ctx.emit('connection/reset')
    await Promise.resolve()
    expect(skillCatalog.sources).not.toHaveBeenCalled()

    const section = face(slots)
    await section.actions.load()
    expect(section.hooks.skillsSection.getSnapshot().status).toBe('ready')

    remote.emit('skill-catalog/changed', [])
    await vi.waitFor(() => { expect(skillCatalog.sources).toHaveBeenCalledTimes(2) })
    ctx.emit('connection/reset')
    await vi.waitFor(() => { expect(skillCatalog.sources).toHaveBeenCalledTimes(3) })
  })

  it('removes the section and stops listening on teardown', async () => {
    const { ctx, slots, remote, skillCatalog } = await bench()
    declareRoot(slots)
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    await face(slots).actions.load()

    await fiber.dispose()

    expect(slots.entries('settings.section')).toHaveLength(0)
    remote.emit('skill-catalog/changed', [])
    ctx.emit('connection/reset')
    await Promise.resolve()
    expect(skillCatalog.sources).toHaveBeenCalledOnce()
  })
})
