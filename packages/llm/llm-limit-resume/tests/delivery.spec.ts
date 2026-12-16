import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Context } from '@squidharness/cordis'
import type { Agent } from '@squidharness/squid-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@squidharness/squid-agent-loop-testkit'
import { createUserMessage, LlmAdapter } from '@squidharness/squid-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@squidharness/squid-llm'
import { SessionId } from '@squidharness/squid-session'
import LlmLimitResumeService, { DEFAULT_RESUME_PROMPT, LimitResumeId } from '../src/index.ts'
import type { LimitResumeScheduledEventData } from '../src/index.ts'
import { mountSchedule, NOW, RATE_LIMIT, resumeEvents } from './harness.ts'

/** The first request hits the provider limit; every later request answers. */
class LimitedAdapter extends LlmAdapter {
  calls = 0

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model, context: { contextWindow: 100_000 } })
  }

  async * stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls += 1
    if (this.calls === 1) {
      yield { type: 'finish', reason: { kind: 'error', failure: RATE_LIMIT } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'resumed' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

let ctx: Context | undefined

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
  vi.useRealTimers()
})

/**
 * Resolve when the Agent next reports idle.
 * @param owner - context emitting Agent status.
 * @param agent - the Agent to watch.
 * @returns a promise for the next idle report.
 */
function nextIdle(owner: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => {
    const dispose = owner.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') {
        dispose()
        resolve()
      }
    })
  })
}

it('AC-9: delivers the resume prompt as a schedule-sourced message at the reset time, and a new turn starts', async () => {
  const test = ctx = new Context()
  await mountAgentLoopTestDependencies(test)
  const loop = await mountAgentLoopTestHarness(test)
  const adapter = new LimitedAdapter()
  test.llm.registerAdapter(['mock'], adapter)
  // Created before the schedule's stand-in persistence exists, so the loop keeps the Session in memory.
  const agent = await loop.create(SessionId('main'), { provider: 'mock', model: 'mock' })
  await mountSchedule(test)
  await test.plugin(LlmLimitResumeService, { mode: 'auto' })

  const failed = nextIdle(test, agent)
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'build it' }], source: { kind: 'user' } }))
  await failed
  // Every queued resume operation has finished once this no-op cancel returns.
  await test.llmLimitResume.cancel({ sessionId: agent.session.id, resumeId: LimitResumeId('settle') })
  expect(resumeEvents(agent.session)).toEqual([expect.objectContaining({
    type: 'llm/limit-resume-scheduled', data: expect.objectContaining({ turn: 1, at: NOW + 90_000, trigger: 'auto' }) as LimitResumeScheduledEventData,
  })])

  await vi.advanceTimersByTimeAsync(89_000)
  expect(adapter.calls).toBe(1)
  const resumed = nextIdle(test, agent)
  await vi.advanceTimersByTimeAsync(1_000)
  await resumed

  const events = agent.session.snapshotEvents()
  const messages = events.flatMap(event => event.type === 'user/message' ? [event.data] : [])
  expect(messages.map(message => message.source)).toEqual([{ kind: 'user' }, { kind: 'schedule' }])
  const delivered = messages.at(-1)?.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
  expect(delivered).toContain(DEFAULT_RESUME_PROMPT)
  expect(events.flatMap(event => event.type === 'turn/start' ? [event.data.turn] : [])).toEqual([1, 2])
  expect(events.find(event => event.type === 'turn/end' && event.data.turn === 2))
    .toMatchObject({ data: { reason: { kind: 'completed' } } })
  expect(adapter.calls).toBe(2)
  expect(await test.schedule.catalog()).toEqual([expect.objectContaining({ status: 'inactive' })])
  // A schedule-sourced message is not a user message, so nothing was cancelled.
  expect(resumeEvents(agent.session)).toHaveLength(1)
})
