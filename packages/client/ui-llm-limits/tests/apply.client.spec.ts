/** The mode card and the failure-row action follow namespace availability and plugin disposal. */
import { Context } from '@anotherharness/cordis'
import { expect, it, vi } from 'vitest'
import { SlotRegistry } from '@anotherharness/ah-client-ui-renderer/client'
import { TestRemote } from '@anotherharness/ah-client-test-runtime'
import { LocaleRuntime } from '@anotherharness/ah-client-locale/client'
import { apply as settingsApply, inject as settingsInject } from '@anotherharness/ah-client-ui-settings/client'
import { LimitResumeId } from '@anotherharness/ah-llm-limit-resume/client'
import { apply, inject, LIMIT_RESUME_NAMESPACE } from '../src/client/index.ts'
import type { ModeCardInjected, ResumeActionInjected } from '../src/client/index.ts'
import { apply as hostApply } from '../src/index.ts'

const SERVED = {
  ns: LIMIT_RESUME_NAMESPACE, schema: {}, applies: 'live', secrets: [], revision: 1,
  value: { mode: 'ask', codes: ['RATE_LIMIT'], maxDelayMs: 86_400_000, maxConsecutiveResumes: 3 },
}

it('registers both entries only while the namespace is served, wires the Remote, and removes them on disposal', async () => {
  expect(hostApply).not.toThrow()
  const ctx = new Context()
  try {
    await ctx.plugin(SlotRegistry).await()
    ctx.provide('locale', new LocaleRuntime(ctx))
    const describe = vi.fn(async () => ({ ok: true as const, value: {
      writable: true, hasDocument: true, namespaces: [] as (typeof SERVED)[],
    } }))
    const schedule = vi.fn(async () => ({ resumeId: LimitResumeId('resume-1'), at: 5 }))
    const cancel = vi.fn(async () => ({ cancelled: true }))
    const remote = new TestRemote(ctx, { settings: { describe }, llmLimitResume: { schedule, cancel } })
    await ctx.plugin({ inject: [...settingsInject], apply: settingsApply }).await()
    const slots = ctx.get('slots') as SlotRegistry
    slots.register({ name: 'root', children: {
      'settings.models.footer': { kind: 'list', scope: 'root' },
      'conversation.chat.turn-error-actions': { kind: 'list', scope: 'session' },
    } } as never, () => null)
    const fiber = ctx.plugin({ inject, apply })
    await fiber.await()
    await ctx.configForms.describe().ensure()
    expect(slots.entries('settings.models.footer')).toHaveLength(0)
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
    await fiber.dispose()
  } finally {
    await ctx.fiber.dispose()
  }
})
