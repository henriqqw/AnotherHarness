/** The mode card and the failure-row action follow namespace availability and plugin disposal. */
import { Context } from '@anotherharness/cordis'
import { expect, it, vi } from 'vitest'
import { SlotRegistry } from '@anotherharness/ah-client-ui-renderer/client'
import { TestRemote } from '@anotherharness/ah-client-test-runtime'
import { LocaleRuntime } from '@anotherharness/ah-client-locale/client'
import { apply as settingsApply, inject as settingsInject } from '@anotherharness/ah-client-ui-settings/client'
import { LimitResumeId } from '@anotherharness/ah-llm-limit-resume/client'
import { apply, COMBOS_ENTRY, FALLBACK_NAMESPACE, inject, LIMIT_RESUME_NAMESPACE } from '../src/client/index.ts'
import type { FallbackChipInjected } from '../src/client/FallbackChip.tsx'
import type { CombosSectionInjected, FallbackCardInjected, ModeCardInjected, ResumeActionInjected } from '../src/client/index.ts'
import { apply as hostApply } from '../src/index.ts'

const CATALOG = { default: { provider: 'p', model: 'pm' }, routableProviders: ['p'], groups: [], failures: [] }

const FALLBACK_SERVED = {
  ns: FALLBACK_NAMESPACE, schema: {}, applies: 'live', secrets: [], revision: 1,
  value: { chain: [] },
}

const SERVED = {
  ns: LIMIT_RESUME_NAMESPACE, schema: {}, applies: 'live', secrets: [], revision: 1,
  value: { mode: 'ask', codes: ['RATE_LIMIT'], maxDelayMs: 86_400_000, maxConsecutiveResumes: 3 },
}

it('AC-11 AC-13 registers each entry only while its namespace is served, wires the Remotes, and removes them on disposal', async () => {
  expect(hostApply).not.toThrow()
  const ctx = new Context()
  try {
    await ctx.plugin(SlotRegistry).await()
    ctx.provide('locale', new LocaleRuntime(ctx))
    const describe = vi.fn(async () => ({ ok: true as const, value: {
      writable: true, hasDocument: true, namespaces: [] as (typeof SERVED | typeof FALLBACK_SERVED)[],
    } }))
    const schedule = vi.fn(async () => ({ resumeId: LimitResumeId('resume-1'), at: 5 }))
    const cancel = vi.fn(async () => ({ cancelled: true }))
    const modelCatalog = vi.fn(async () => ({ ok: true as const, value: CATALOG }))
    const remote = new TestRemote(ctx, { settings: { describe }, llmLimitResume: { schedule, cancel }, session: { modelCatalog } })
    await ctx.plugin({ inject: [...settingsInject], apply: settingsApply }).await()
    const slots = ctx.get('slots') as SlotRegistry
    slots.register({ name: 'root', children: {
      'settings.models.top': { kind: 'list', scope: 'root' },
      'settings.models.footer': { kind: 'list', scope: 'root' },
      'conversation.chat.turn-error-actions': { kind: 'list', scope: 'session' },
      'conversation.composer.dock': { kind: 'list', scope: 'session' },
    } } as never, () => null)
    const fiber = ctx.plugin({ inject, apply })
    await fiber.await()
    await ctx.configForms.describe().ensure()
    expect(slots.entries('settings.models.footer')).toHaveLength(0)
    expect(slots.entries('settings.models.top')).toHaveLength(0)
    expect(slots.entries('conversation.chat.turn-error-actions')).toHaveLength(0)

    describe.mockResolvedValue({ ok: true, value: { writable: true, hasDocument: true, namespaces: [SERVED] } })
    remote.emit('settings/document-updated', [LIMIT_RESUME_NAMESPACE, 1])
    await vi.waitFor(() => { expect(slots.entries('settings.models.footer')).toHaveLength(1) })
    expect(slots.entries('settings.models.footer')[0]!.options).toMatchObject({ id: LIMIT_RESUME_NAMESPACE, order: 10 })
    expect(slots.entries('conversation.chat.turn-error-actions')).toHaveLength(1)

    const card = slots.entries('settings.models.footer')[0]!.inject!()
    const setMode = card.setMode as ModeCardInjected['setMode']
    const cardHooks = card.hooks as ModeCardInjected['hooks']
    const set = vi.spyOn(ctx.configForms.get(LIMIT_RESUME_NAMESPACE), 'set').mockResolvedValue(true)
    await setMode('auto')
    expect(set).toHaveBeenCalledExactlyOnceWith('mode', 'auto')
    expect(cardHooks.mutation.getSnapshot()).toEqual({ busy: false, failed: false })

    const action = slots.entries('conversation.chat.turn-error-actions')[0]!.inject!('main' as never)
    const scheduleResume = action.schedule as ResumeActionInjected['schedule']
    const cancelResume = action.cancel as ResumeActionInjected['cancel']
    await scheduleResume(4)
    expect(schedule).toHaveBeenCalledExactlyOnceWith({ sessionId: 'main', turn: 4 })
    await cancelResume(LimitResumeId('resume-1'))
    expect(cancel).toHaveBeenCalledExactlyOnceWith({ sessionId: 'main', resumeId: 'resume-1' })

    describe.mockResolvedValue({ ok: true, value: { writable: true, hasDocument: true, namespaces: [] } })
    remote.emit('settings/document-updated', [LIMIT_RESUME_NAMESPACE, 2])
    await vi.waitFor(() => { expect(slots.entries('settings.models.footer')).toHaveLength(0) })
    expect(slots.entries('conversation.chat.turn-error-actions')).toHaveLength(0)

    // AC-11, AC-2, AC-13: the combos, the fallback card, and the composer chip follow the llm-fallback namespace.
    expect(slots.entries('conversation.composer.dock')).toHaveLength(0)
    expect(slots.entries('settings.models.top')).toHaveLength(0)
    describe.mockResolvedValue({ ok: true, value: { writable: true, hasDocument: true, namespaces: [FALLBACK_SERVED] } })
    remote.emit('settings/document-updated', [FALLBACK_NAMESPACE, 3])
    await vi.waitFor(() => { expect(slots.entries('settings.models.footer')).toHaveLength(1) })
    expect(slots.entries('settings.models.footer')[0]!.options).toMatchObject({ id: FALLBACK_NAMESPACE, order: 20 })
    expect(slots.entries('conversation.composer.dock')[0]!.options).toMatchObject({ id: FALLBACK_NAMESPACE })
    expect(slots.entries('settings.models.top')[0]!.options).toMatchObject({ id: COMBOS_ENTRY, order: 10 })
    expect(slots.entries('conversation.chat.turn-error-actions')).toHaveLength(0)

    const editor = slots.entries('settings.models.footer')[0]!.inject!()
    const editorHooks = editor.hooks as FallbackCardInjected['hooks']
    await vi.waitFor(() => { expect(editorHooks.catalog.getSnapshot()).toEqual(CATALOG) })
    const setChain = editor.setChain as FallbackCardInjected['setChain']
    const setFallback = vi.spyOn(ctx.configForms.get(FALLBACK_NAMESPACE), 'set').mockResolvedValue(true)
    await setChain([{ provider: 'p', model: 'pm' }])
    expect(setFallback).toHaveBeenCalledExactlyOnceWith('chain', [{ provider: 'p', model: 'pm' }])
    expect(editorHooks.mutation.getSnapshot()).toEqual({ busy: false, failed: false })
    await (editor.setOption as FallbackCardInjected['setOption'])('returnToPrimary', false)
    expect(setFallback).toHaveBeenLastCalledWith('returnToPrimary', false)

    const combos = slots.entries('settings.models.top')[0]!.inject!()
    const combosHooks = combos.hooks as CombosSectionInjected['hooks']
    expect(combosHooks.catalog).toBe(editorHooks.catalog)
    expect(combosHooks.mutation).not.toBe(editorHooks.mutation)
    expect(await (combos.setCombos as CombosSectionInjected['setCombos'])([{ id: 'work', name: 'Work', entries: [] }])).toBe(true)
    expect(setFallback).toHaveBeenLastCalledWith('combos', [{ id: 'work', name: 'Work', entries: [] }])

    // A refused or failed catalog read leaves the last catalog in place.
    modelCatalog.mockResolvedValueOnce({ ok: false, error: { code: 'x', message: 'refused' } } as never)
    slots.entries('settings.models.footer')[0]!.inject!()
    modelCatalog.mockRejectedValueOnce(new Error('Disconnected'))
    slots.entries('settings.models.footer')[0]!.inject!()
    await vi.waitFor(() => { expect(modelCatalog).toHaveBeenCalledTimes(4) })
    expect(editorHooks.catalog.getSnapshot()).toEqual(CATALOG)

    // AC-14: the chip reads combo names from the same catalog, loaded when it mounts.
    const chip = slots.entries('conversation.composer.dock')[0]!.inject!('main' as never)
    expect((chip.hooks as FallbackChipInjected['hooks']).catalog).toBe(editorHooks.catalog)
    await vi.waitFor(() => { expect(modelCatalog).toHaveBeenCalledTimes(5) })

    describe.mockResolvedValue({ ok: true, value: { writable: true, hasDocument: true, namespaces: [] } })
    remote.emit('settings/document-updated', [FALLBACK_NAMESPACE, 4])
    await vi.waitFor(() => { expect(slots.entries('settings.models.footer')).toHaveLength(0) })
    expect(slots.entries('conversation.composer.dock')).toHaveLength(0)
    expect(slots.entries('settings.models.top')).toHaveLength(0)
    await fiber.dispose()
  } finally {
    await ctx.fiber.dispose()
  }
})
