import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@anotherharness/cordis'
import { SessionId } from '@anotherharness/ah-session'
import LlmLimitResumeService, {
  DEFAULT_RESUME_PROMPT,
  DEFAULT_RESUME_TITLE,
  limitResumeAutomatic,
  limitResumeEligibility,
} from '../src/index.ts'
import type { LimitResumeSettings } from '../src/index.ts'
import { failTurn, harness, messageTurn, NOW, RATE_LIMIT, resumeEvents, session, settle, stateOf } from './harness.ts'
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

async function mount(config: Parameters<typeof harness>[0] = {}): Promise<Harness> {
  h = await harness(config)
  return h
}

const AUTO: LimitResumeSettings = {
  mode: 'auto', codes: ['RATE_LIMIT', 'QUOTA', 'ACCOUNT_QUOTA'], maxDelayMs: 86_400_000, maxConsecutiveResumes: 3,
}

describe('automatic resume', () => {
  it('AC-7: schedules exactly one task for the reset time and logs one auto resume, and a repeated notification creates nothing', async () => {
    const test = await mount({ mode: 'auto' })
    const main = session(test)
    failTurn(main, 1)
    await settle(test, main)

    const tasks = await test.ctx.schedule.catalog()
    expect(tasks).toEqual([expect.objectContaining({
      sessionId: main.id, status: 'active', kind: 'at', title: DEFAULT_RESUME_TITLE, prompt: DEFAULT_RESUME_PROMPT,
      scheduledAt: new Date(NOW + 90_000).toISOString(),
    })])
    const [scheduled] = resumeEvents(main)
    expect(resumeEvents(main)).toHaveLength(1)
    expect(scheduled).toMatchObject({
      type: 'llm/limit-resume-scheduled',
      data: { turn: 1, at: NOW + 90_000, scheduleId: tasks[0]?.id, trigger: 'auto', failure: RATE_LIMIT },
    })

    const turnEnd = main.snapshotEvents().find(event => event.type === 'turn/end')
    test.ctx.emit('session/event', main, turnEnd!)
    await settle(test, main)
    expect(await test.ctx.schedule.catalog()).toHaveLength(1)
    expect(resumeEvents(main)).toHaveLength(1)
    // A click on the same turn returns the resume already pending.
    await expect(test.service.schedule({ sessionId: main.id, turn: 1 }))
      .resolves.toEqual({ resumeId: (scheduled?.data as { resumeId: string }).resumeId, at: NOW + 90_000 })
    expect(resumeEvents(main)).toHaveLength(1)
  })

  it('AC-7: schedules a reset that has already passed one second ahead, since the schedule needs a future time', async () => {
    const test = await mount({ mode: 'auto' })
    const main = session(test)
    failTurn(main, 1, { ...RATE_LIMIT, providerRetryAfterMs: 400 })
    await settle(test, main)

    expect(await test.ctx.schedule.catalog()).toEqual([expect.objectContaining({
      kind: 'after', afterSeconds: 1, scheduledAt: new Date(NOW + 1000).toISOString(),
    })])
    expect(resumeEvents(main)[0]?.data).toMatchObject({ at: NOW + 1000, trigger: 'auto' })
  })

  it('AC-7: uses the configured title and prompt', async () => {
    const test = await mount({ mode: 'auto', resumeTitle: 'Retry later', resumePrompt: 'Pick up where you stopped.' })
    const main = session(test)
    failTurn(main, 1)
    await settle(test, main)

    expect(await test.ctx.schedule.catalog()).toEqual([
      expect.objectContaining({ title: 'Retry later', prompt: 'Pick up where you stopped.' }),
    ])
  })

  it('AC-10: stops scheduling without a click after maxConsecutiveResumes uncancelled resumes, until a user message', async () => {
    const test = await mount({ mode: 'auto', maxConsecutiveResumes: 2 })
    const main = session(test)
    failTurn(main, 1)
    await settle(test, main)
    // The first resume delivered: a scheduled message opened turn 2, which failed again.
    messageTurn(main, 2, 'schedule')
    main.append('turn/end', { turn: 2, reason: { kind: 'error', error: RATE_LIMIT } })
    await settle(test, main)
    expect(resumeEvents(main).map(event => event.type)).toEqual(['llm/limit-resume-scheduled', 'llm/limit-resume-scheduled'])

    messageTurn(main, 3, 'schedule')
    main.append('turn/end', { turn: 3, reason: { kind: 'error', error: RATE_LIMIT } })
    await settle(test, main)
    expect(resumeEvents(main)).toHaveLength(2)
    expect(await test.ctx.schedule.catalog()).toHaveLength(2)
    // The failure row offers the ask button: eligible, and not scheduled without a click.
    const view = stateOf(test, main).view
    const settings: LimitResumeSettings = { ...AUTO, maxConsecutiveResumes: 2 }
    expect(view.consecutive).toBe(2)
    expect(limitResumeEligibility(view, settings, 3)).toEqual({ kind: 'eligible', at: NOW + 90_000 })
    expect(limitResumeAutomatic(view, settings, 3)).toBe(false)

    // A user message resets the count, so the next failure resumes without a click again.
    messageTurn(main, 4)
    main.append('turn/end', { turn: 4, reason: { kind: 'error', error: RATE_LIMIT } })
    await settle(test, main)
    expect(stateOf(test, main).view.consecutive).toBe(1)
    expect(resumeEvents(main).at(-1)).toMatchObject({ type: 'llm/limit-resume-scheduled', data: { turn: 4, trigger: 'auto' } })
  })

  it('AC-10: a cancelled resume no longer counts toward the limit', async () => {
    const test = await mount({ mode: 'auto', maxConsecutiveResumes: 1 })
    const main = session(test)
    failTurn(main, 1)
    await settle(test, main)
    const pending = stateOf(test, main).view.pending
    expect(pending).not.toBeNull()
    await expect(test.service.cancel({ sessionId: main.id, resumeId: pending!.resumeId })).resolves.toEqual({ cancelled: true })
    expect(stateOf(test, main).view.consecutive).toBe(0)

    messageTurn(main, 2, 'schedule')
    main.append('turn/end', { turn: 2, reason: { kind: 'error', error: RATE_LIMIT } })
    await settle(test, main)
    expect(resumeEvents(main).at(-1)).toMatchObject({ type: 'llm/limit-resume-scheduled', data: { turn: 2 } })
  })

  it('AC-11: mode off creates no task and logs nothing, and the Remote refuses with off', async () => {
    const test = await mount({ mode: 'off' })
    const main = session(test)
    failTurn(main, 1)
    await settle(test, main)

    expect(await test.ctx.schedule.catalog()).toEqual([])
    expect(resumeEvents(main)).toEqual([])
    expect(limitResumeEligibility(stateOf(test, main).view, { ...AUTO, mode: 'off' }, 1))
      .toEqual({ kind: 'ineligible', reason: 'off' })
    await expect(test.service.schedule({ sessionId: main.id, turn: 1 }))
      .rejects.toMatchObject({ code: 'limit-resume/not-eligible', details: { reason: 'off' } })
    expect(await test.ctx.schedule.catalog()).toEqual([])
  })

  it('AC-11: mode ask schedules nothing until the click, which logs trigger ask', async () => {
    const test = await mount()
    const main = session(test)
    failTurn(main, 1)
    await settle(test, main)
    expect(await test.ctx.schedule.catalog()).toEqual([])
    expect(resumeEvents(main)).toEqual([])

    const result = await test.service.schedule({ sessionId: main.id, turn: 1 })
    expect(result).toEqual({ resumeId: expect.stringMatching(/^limit-resume-/u) as unknown, at: NOW + 90_000 })
    const tasks = await test.ctx.schedule.catalog()
    expect(tasks).toEqual([expect.objectContaining({ status: 'active', scheduledAt: new Date(NOW + 90_000).toISOString() })])
    expect(resumeEvents(main)).toEqual([expect.objectContaining({
      type: 'llm/limit-resume-scheduled',
      data: { resumeId: result.resumeId, turn: 1, at: NOW + 90_000, scheduleId: tasks[0]?.id, trigger: 'ask', failure: RATE_LIMIT },
    })])
    expect(stateOf(test, main).view.pending).toEqual({ resumeId: result.resumeId, turn: 1, at: NOW + 90_000 })
    await expect(test.service.schedule({ sessionId: main.id, turn: 1 })).resolves.toEqual(result)
    expect(await test.ctx.schedule.catalog()).toHaveLength(1)
  })
})

describe('eligibility', () => {
  it('AC-12: a subagent Session gets no task and no event, automatically or through the Remote', async () => {
    const test = await mount({ mode: 'auto' })
    const parent = session(test, 'parent')
    const child = session(test, 'child', { origin: 'subagent', parentSession: parent.id })
    const delegated = session(test, 'delegated', { delegationDepth: 1, parentSession: parent.id })
    for (const target of [child, delegated]) {
      failTurn(target, 1)
      await settle(test, target)
      await expect(test.service.schedule({ sessionId: target.id, turn: 1 }))
        .rejects.toMatchObject({ code: 'limit-resume/not-eligible', details: { reason: 'subagent' } })
      expect(resumeEvents(target)).toEqual([])
      expect(stateOf(test, target).view.topLevel).toBe(false)
    }
    expect(await test.ctx.schedule.catalog()).toEqual([])
    expect(test.resolveAgent).not.toHaveBeenCalledWith(child.id)
  })

  it('refuses a turn that is not the latest, a code outside codes, a failure without a delay, and a delay past maxDelayMs', async () => {
    const test = await mount({ maxDelayMs: 60_000, codes: ['RATE_LIMIT', 'QUOTA'] })
    const cases: Array<[string, (target: ReturnType<typeof session>) => void, number, string]> = [
      ['not-latest', (target) => { failTurn(target, 1); failTurn(target, 2) }, 1, 'not-latest'],
      ['code', (target) => { failTurn(target, 1, { message: 'boom', code: 'SERVER', status: 500 }) }, 1, 'code'],
      ['account', (target) => { failTurn(target, 1, { ...RATE_LIMIT, code: 'ACCOUNT_QUOTA' }) }, 1, 'code'],
      ['completed', (target) => {
        target.append('turn/start', { turn: 1 })
        target.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      }, 1, 'code'],
      ['no-delay', (target) => { failTurn(target, 1, { message: 'quota', code: 'QUOTA' }) }, 1, 'no-reset-time'],
      ['too-far', (target) => { failTurn(target, 1, { ...RATE_LIMIT, providerRetryAfterMs: 60_001 }) }, 1, 'too-far'],
    ]
    for (const [id, prepare, turn, reason] of cases) {
      const target = session(test, id)
      prepare(target)
      await expect(test.service.schedule({ sessionId: target.id, turn }))
        .rejects.toMatchObject({ code: 'limit-resume/not-eligible', details: { reason } })
      expect(resumeEvents(target)).toEqual([])
    }
    const exact = session(test, 'exact')
    failTurn(exact, 1, { ...RATE_LIMIT, providerRetryAfterMs: 60_000 })
    await expect(test.service.schedule({ sessionId: exact.id, turn: 1 })).resolves.toMatchObject({ at: NOW + 60_000 })
    expect(await test.ctx.schedule.catalog()).toHaveLength(1)
  })

  it('reports an unknown Session with the session controller error', async () => {
    const test = await mount()
    await expect(test.service.schedule({ sessionId: SessionId('missing'), turn: 1 }))
      .rejects.toMatchObject({ code: 'session/not-found', details: { sessionId: 'missing' } })
    await expect(test.service.cancel({ sessionId: SessionId('missing'), resumeId: 'r' as never }))
      .rejects.toMatchObject({ code: 'session/not-found' })
  })

})

describe('background operations', () => {
  it('logs a failed automatic schedule instead of throwing into the dispatch', async () => {
    const test = await mount({ mode: 'auto' })
    const warn = vi.spyOn(test.ctx.logger, 'warn').mockImplementation(() => {})
    vi.spyOn(test.ctx.schedule, 'create').mockRejectedValueOnce(new Error('disk full'))
    const main = session(test)
    failTurn(main, 1)
    await settle(test, main)

    expect(resumeEvents(main)).toEqual([])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('disk full'))
  })

  it('skips an operation whose Session left the store before it ran', async () => {
    const test = await mount({ mode: 'auto' })
    const create = vi.spyOn(test.ctx.schedule, 'create')
    const gone = test.ctx.sessions.prepare(SessionId('gone'))
    const detach = test.ctx.sessions.enter(gone)
    test.ctx.sessions.announce(gone)
    failTurn(gone, 1)
    detach()
    await vi.advanceTimersByTimeAsync(1)

    expect(create).not.toHaveBeenCalled()
    expect(resumeEvents(gone)).toEqual([])
  })

  it('waits for queued operations before the plugin unloads', async () => {
    const test = await mount({ mode: 'auto' })
    const main = session(test)
    const release = Promise.withResolvers<undefined>()
    const create = test.ctx.schedule.create.bind(test.ctx.schedule)
    vi.spyOn(test.ctx.schedule, 'create').mockImplementationOnce(async (...args) => {
      await release.promise
      return create(...args)
    })
    failTurn(main, 1)
    await vi.advanceTimersByTimeAsync(1)
    let unloaded = false
    const unload = test.fiber.dispose().then(() => { unloaded = true })
    await vi.advanceTimersByTimeAsync(1)
    expect(unloaded).toBe(false)
    release.resolve(undefined)
    await unload
    expect(resumeEvents(main)).toHaveLength(1)
  })
})

describe('Config', () => {
  const resolve = (config: Record<string, unknown>) => LlmLimitResumeService.Config(config)

  it('defaults to ask with the three limit codes, a 24 hour cap, and three consecutive resumes', () => {
    const config = resolve({})
    expect({
      mode: config.mode.get(),
      codes: config.codes.get(),
      resumeTitle: config.resumeTitle.get(),
      resumePrompt: config.resumePrompt.get(),
      maxConsecutiveResumes: config.maxConsecutiveResumes.get(),
      maxDelayMs: config.maxDelayMs.get(),
    }).toEqual({
      mode: 'ask',
      codes: ['RATE_LIMIT', 'QUOTA', 'ACCOUNT_QUOTA'],
      resumeTitle: DEFAULT_RESUME_TITLE,
      resumePrompt: DEFAULT_RESUME_PROMPT,
      maxConsecutiveResumes: 3,
      maxDelayMs: 86_400_000,
    })
  })

  it.each([
    ['an unknown mode', { mode: 'always' }],
    ['empty codes', { codes: [] }],
    ['an empty code', { codes: [''] }],
    ['a blank prompt', { resumePrompt: '   ' }],
    ['a blank title', { resumeTitle: ' ' }],
    ['a title over 120 characters', { resumeTitle: 'x'.repeat(121) }],
    ['a fractional cap', { maxConsecutiveResumes: 1.5 }],
    ['a zero cap', { maxConsecutiveResumes: 0 }],
    ['a zero delay', { maxDelayMs: 0 }],
    ['an unsafe delay', { maxDelayMs: Number.MAX_SAFE_INTEGER + 2 }],
  ])('rejects %s at load', (_name, config) => {
    expect(() => resolve(config)).toThrow()
  })

  it('rejects repeated codes at load', () => {
    const ctx = new Context()
    expect(() => new LlmLimitResumeService(ctx, resolve({ codes: ['RATE_LIMIT', 'RATE_LIMIT'] })))
      .toThrow('llm-limit-resume: codes must not repeat a code')
  })

  it('turns off the automatic settings page, since the client renders the mode control', async () => {
    const test = await mount()
    const dispose = vi.fn()
    const configure = vi.fn(() => dispose)
    test.ctx.provide('settings', { configure } as never)
    await vi.advanceTimersByTimeAsync(0)
    expect(configure).toHaveBeenCalledExactlyOnceWith({ auto: false }, test.fiber)
    await test.fiber.dispose()
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('accepts a 120 character title', () => {
    expect(resolve({ resumeTitle: 'x'.repeat(120) }).resumeTitle.get()).toHaveLength(120)
  })
})
