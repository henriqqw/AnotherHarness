/** Host harness: real Sessions, projections, schedule, and domain storage around the resume service. */
import { Context } from '@squidharness/cordis'
import AgentRegistry from '@squidharness/squid-agent'
import { createUserMessage } from '@squidharness/squid-llm'
import type { LlmFailure } from '@squidharness/squid-llm'
import ScheduleService from '@squidharness/squid-schedule'
import SessionStore, { SessionId } from '@squidharness/squid-session'
import type { CreateSessionOptions, Session, SessionEvent } from '@squidharness/squid-session'
import SessionProjectionRegistry from '@squidharness/squid-session-projection'
import Storage from '@squidharness/squid-storage'
import { DomainFacility } from '@squidharness/squid-storage-domain'
import SystemPrompt from '@squidharness/squid-system-prompt'
import ToolRuntime from '@squidharness/squid-tools'
import { RemoteError } from '@squidharness/squid-typert-protocol'
import { vi } from 'vitest'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import LlmLimitResumeService, { LimitResumeId } from '../src/index.ts'
import type { ConfigInput, LlmLimitResumeState } from '../src/index.ts'

/** Wall-clock instant every case starts at. */
export const NOW = Date.parse('2026-12-14T12:00:00.000Z')

/** A provider limit that resets in 90 seconds. */
export const RATE_LIMIT: LlmFailure = { message: 'slow down', code: 'RATE_LIMIT', status: 429, providerRetryAfterMs: 90_000 }

/**
 * Mount memory domain storage, a session-controller stand-in, and the real schedule.
 * The stand-in resolves the loop's Agent when one exists, else a bare Session holder.
 * @param ctx - context with Sessions, projections, agents, prompts, and tools mounted.
 * @returns the session-controller stand-in.
 */
export async function mountSchedule(ctx: Context) {
  await ctx.plugin(Storage)
  const backend = new MemoryStorageBackend(new MemoryMediaPool())
  ctx.effect(() => ctx.storage.backend.register('fixture', backend))
  ctx.effect(() => async () => { await backend.close() })
  const facility = new DomainFacility(ctx, { backend: 'fixture' })
  ctx.effect(() => {
    const unmount = ctx.storage.mount('domain', facility)
    ctx.provide('storageDomain', facility)
    return async () => { await facility.closeAll(); unmount() }
  })
  const resolveAgent = vi.fn(async (sessionId: SessionId) => {
    const agent = ctx.agents.get(sessionId)
    if (agent !== undefined) return { agent }
    const session = ctx.sessions.get(sessionId)
    return session === undefined
      ? { error: new RemoteError('session/not-found', `session "${sessionId}" not found`, { sessionId }) }
      : { agent: { session } }
  })
  ctx.provide('sessionController', { resolveAgent } as never)
  // Schedule flushes through this event; persistence itself is never called.
  ctx.provide('sessionPersistence', {} as never)
  ctx.on('session/flush', async () => {})
  await ctx.plugin(ScheduleService)
  return resolveAgent
}

/**
 * Mount the resume service over real Sessions, projections, schedule, and memory storage.
 * @param config - resume Config for this case.
 * @returns the context, the session-controller stand-in, and the service.
 */
export async function harness(config: ConfigInput = {}) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime)
  const resolveAgent = await mountSchedule(ctx)
  const fiber = await ctx.plugin(LlmLimitResumeService, config)
  return { ctx, fiber, resolveAgent, service: ctx.llmLimitResume }
}

/** The harness one case mounted. */
export type Harness = Awaited<ReturnType<typeof harness>>

/**
 * Create a Session the store owns.
 * @param h - mounted harness.
 * @param id - Session identity.
 * @param meta - optional lineage, such as a subagent origin.
 * @returns the live Session.
 */
export function session(h: Harness, id = 'main', meta?: CreateSessionOptions['meta']): Session {
  return h.ctx.sessions.create(SessionId(id), meta === undefined ? undefined : { meta })
}

/**
 * Log one turn that ended with a provider failure, as the agent loop does.
 * @param target - Session receiving the turn.
 * @param turn - turn number.
 * @param failure - failure recorded on `turn/end`.
 */
export function failTurn(target: Session, turn: number, failure: LlmFailure = RATE_LIMIT): void {
  target.append('turn/start', { turn })
  target.append('turn/end', { turn, reason: { kind: 'error', error: failure } })
}

/**
 * Log one turn opened by a human message.
 * @param target - Session receiving the turn.
 * @param turn - turn number.
 * @param kind - message source; `user` is a human message.
 */
export function messageTurn(target: Session, turn: number, kind: 'user' | 'schedule' = 'user'): void {
  target.append('turn/start', { turn })
  target.append('user/message', createUserMessage({
    content: [{ type: 'text', text: 'carry on' }], source: kind === 'user' ? { kind: 'user' } : { kind: 'schedule' },
  }), { surfaceOp: 'append' })
}

/**
 * Wait until every operation queued for the Session so far has finished:
 * a cancel for an unknown resume runs after them and changes nothing.
 * @param h - mounted harness.
 * @param target - Session whose queue drains.
 */
export async function settle(h: Harness, target: Session): Promise<void> {
  await h.service.cancel({ sessionId: target.id, resumeId: LimitResumeId('settle') })
}

/**
 * Read the Session's resume state.
 * @param h - mounted harness.
 * @param target - Session to read.
 * @returns the projection state.
 */
export function stateOf(h: Harness, target: Session): LlmLimitResumeState {
  const state = h.ctx.sessionProjections.stateOf(target, 'llmLimitResume')
  if (state === undefined) throw new Error('llmLimitResume is not registered')
  return state
}

/**
 * Every resume event the Session logged, in order.
 * @param target - Session to read.
 * @returns the scheduled and cancelled events.
 */
export function resumeEvents(target: Session): SessionEvent[] {
  return target.snapshotEvents().filter(event => event.type.startsWith('llm/limit-resume-'))
}
