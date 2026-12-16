import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionId, SessionLogOffset } from '@squidharness/squid-session'
import type { Session } from '@squidharness/squid-session'
import type { ScheduleCatalogEntry } from '@squidharness/squid-schedule/client'
import type { LimitResumeScheduleResult } from '../src/index.ts'
import { failTurn, harness, messageTurn, NOW, resumeEvents, session, settle, stateOf } from './harness.ts'
import type { Harness } from './harness.ts'

let h: Harness | undefined

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(async () => {
  await h?.ctx.fiber.dispose()
  h = undefined
  vi.useRealTimers()
})

/** Mount in ask mode and schedule one resume for a failed first turn. */
async function pendingResume(id = 'main'): Promise<{ test: Harness; main: Session; resume: LimitResumeScheduleResult; task: ScheduleCatalogEntry }> {
  const test = h ?? (h = await harness())
  const main = session(test, id)
  failTurn(main, 1)
  const resume = await test.service.schedule({ sessionId: main.id, turn: 1 })
  const task = (await test.ctx.schedule.catalog()).find(entry => entry.sessionId === main.id)
  if (task === undefined) throw new Error('the resume has no task')
  // The create's own `schedule/changed` queued a check; let it finish before a case stubs the catalog.
  await settle(test, main)
  return { test, main, resume, task }
}

/** The last resume event's payload. */
function lastResumeEvent(target: Session): unknown {
  return resumeEvents(target).at(-1)
}

describe('cancellation', () => {
  it('AC-8: a user message deletes the pending task and logs user-message', async () => {
    const { test, main, resume } = await pendingResume()
    messageTurn(main, 2)
    await settle(test, main)

    expect(await test.ctx.schedule.catalog()).toEqual([])
    expect(lastResumeEvent(main)).toMatchObject({
      type: 'llm/limit-resume-cancelled', data: { resumeId: resume.resumeId, reason: 'user-message' },
    })
    expect(stateOf(test, main).resume).toBeNull()
  })

  it('AC-8: Cancel deletes the pending task, logs user-cancel, and returns the row to its unscheduled state', async () => {
    const { test, main, resume } = await pendingResume()
    expect(stateOf(test, main).view.pending).toEqual({ resumeId: resume.resumeId, turn: 1, at: NOW + 90_000 })

    await expect(test.service.cancel({ sessionId: main.id, resumeId: resume.resumeId })).resolves.toEqual({ cancelled: true })
    expect(await test.ctx.schedule.catalog()).toEqual([])
    expect(lastResumeEvent(main)).toMatchObject({
      type: 'llm/limit-resume-cancelled', data: { resumeId: resume.resumeId, reason: 'user-cancel' },
    })
    expect(stateOf(test, main).view).toMatchObject({ pending: null, resumedTurn: 1, consecutive: 0 })
    // A second Cancel finds nothing pending.
    await expect(test.service.cancel({ sessionId: main.id, resumeId: resume.resumeId })).resolves.toEqual({ cancelled: false })
    expect(resumeEvents(main)).toHaveLength(2)
    // The row offers the click again, and it schedules a new resume.
    await expect(test.service.schedule({ sessionId: main.id, turn: 1 })).resolves.not.toEqual(resume)
  })

  it('AC-8: archiving with stop lets schedule delete the task and logs archived', async () => {
    const { test, main, resume } = await pendingResume()
    await test.ctx.parallel('workspace/session-stop', { sessionId: main.id })
    await settle(test, main)

    expect(await test.ctx.schedule.catalog()).toEqual([])
    expect(resumeEvents(main).map(event => event.data)).toEqual([
      expect.objectContaining({ resumeId: resume.resumeId, trigger: 'ask' }),
      { resumeId: resume.resumeId, reason: 'archived' },
    ])
  })

  it('logs nothing when an archived Session has no pending resume or is not loaded', async () => {
    const test = h = await harness()
    const main = session(test)
    failTurn(main, 1)
    await test.ctx.parallel('workspace/session-stop', { sessionId: main.id })
    await test.ctx.parallel('workspace/session-stop', { sessionId: SessionId('cold') })
    await settle(test, main)
    expect(resumeEvents(main)).toEqual([])
  })

  it('leaves a delivered resume alone when the user sends a message', async () => {
    const { test, main, task } = await pendingResume()
    vi.spyOn(test.ctx.schedule, 'catalog').mockResolvedValueOnce([{ ...task, status: 'inactive' }])
    const remove = vi.spyOn(test.ctx.schedule, 'delete')
    messageTurn(main, 2)
    await settle(test, main)

    expect(remove).not.toHaveBeenCalled()
    expect(resumeEvents(main)).toHaveLength(1)
  })

  it('logs nothing for a user message when no resume exists or its task is already gone', async () => {
    const test = h = await harness()
    const fresh = session(test, 'fresh')
    messageTurn(fresh, 1)
    await settle(test, fresh)
    expect(resumeEvents(fresh)).toEqual([])

    const { main } = await pendingResume()
    vi.spyOn(test.ctx.schedule, 'catalog').mockResolvedValueOnce([])
    messageTurn(main, 2)
    await settle(test, main)
    expect(resumeEvents(main)).toHaveLength(1)
  })

  it('returns false for a Cancel after the resume delivered', async () => {
    const { test, main, resume, task } = await pendingResume()
    vi.spyOn(test.ctx.schedule, 'catalog').mockResolvedValueOnce([{ ...task, status: 'inactive' }])
    await expect(test.service.cancel({ sessionId: main.id, resumeId: resume.resumeId })).resolves.toEqual({ cancelled: false })
    expect(resumeEvents(main)).toHaveLength(1)
    expect(await test.ctx.schedule.catalog()).toHaveLength(1)
  })
})

describe('missing tasks', () => {
  it('AC-13: logs task-missing when the task is deleted on the Automation tasks page while the Session is loaded', async () => {
    const { test, main, resume, task } = await pendingResume()
    await expect(test.ctx.schedule.delete({ sessionId: main.id, id: task.id })).resolves.toMatchObject({ deleted: true })
    await settle(test, main)

    expect(lastResumeEvent(main)).toMatchObject({
      type: 'llm/limit-resume-cancelled', data: { resumeId: resume.resumeId, reason: 'task-missing' },
    })
    expect(stateOf(test, main).view.pending).toBeNull()
  })

  it('AC-13: logs task-missing when a restored Session finds its task removed while it was not loaded', async () => {
    const test = h = await harness()
    const cold = test.ctx.sessions.prepare(SessionId('cold'))
    const detach = test.ctx.sessions.enter(cold)
    test.ctx.sessions.announce(cold)
    failTurn(cold, 1)
    const resume = await test.service.schedule({ sessionId: cold.id, turn: 1 })
    const [task] = await test.ctx.schedule.catalog()
    const log = cold.snapshotEvents()
    detach()
    await test.ctx.schedule.delete({ sessionId: cold.id, id: task!.id })

    const restored = test.ctx.sessions.create(SessionId('cold'), { seed: log })
    await settle(test, restored)
    expect(lastResumeEvent(restored)).toMatchObject({
      type: 'llm/limit-resume-cancelled', data: { resumeId: resume.resumeId, reason: 'task-missing' },
    })
  })

  it('AC-13: a fork does not adopt the task of a resume it inherited', async () => {
    const { test, main, resume, task } = await pendingResume('parent')
    const log = main.snapshotEvents()
    const fork = test.ctx.sessions.create(SessionId('fork'), {
      seed: log, inheritedEventCount: SessionLogOffset(log.length), meta: { isSeeded: true, parentSession: main.id },
    })
    await settle(test, fork)

    expect(lastResumeEvent(fork)).toMatchObject({ data: { resumeId: resume.resumeId, reason: 'task-missing' } })
    expect(await test.ctx.schedule.catalog()).toEqual([expect.objectContaining({ id: task.id, status: 'active' })])
    expect(resumeEvents(main)).toHaveLength(1)
  })

  it('AC-13: logs nothing once a later turn started, before or during the task check', async () => {
    const { test, main, task } = await pendingResume()
    vi.spyOn(test.ctx.schedule, 'catalog').mockImplementationOnce(async () => {
      main.append('turn/start', { turn: 2 })
      return []
    })
    test.ctx.emit('schedule/changed')
    await settle(test, main)
    expect(resumeEvents(main)).toHaveLength(1)

    // The resume is no longer the latest turn's, so a deleted task needs no record.
    await test.ctx.schedule.delete({ sessionId: main.id, id: task.id })
    await settle(test, main)
    expect(resumeEvents(main)).toHaveLength(1)
  })

  it('AC-13: a Cancel on a resume whose task is gone logs task-missing and returns false', async () => {
    const { test, main, resume } = await pendingResume()
    vi.spyOn(test.ctx.schedule, 'catalog').mockResolvedValueOnce([])
    await expect(test.service.cancel({ sessionId: main.id, resumeId: resume.resumeId })).resolves.toEqual({ cancelled: false })
    expect(lastResumeEvent(main)).toMatchObject({ data: { resumeId: resume.resumeId, reason: 'task-missing' } })
  })
})
