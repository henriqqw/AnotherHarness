import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@anotherharness/cordis'
import SessionStore, { SessionId } from '@anotherharness/ah-session'
import JsonlSessionPersistence from '@anotherharness/ah-session-persistence-jsonl'
import { FallbackId } from '@anotherharness/ah-llm-fallback'
import type {} from '../src/index.ts'
import { agentOnPrimary, harness, rateLimit, text, turn } from './harness.ts'

const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function backend(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  const root = await mkdtemp(join(tmpdir(), 'ah-llm-fallback-jsonl-'))
  dirs.push(root)
  await ctx.plugin(JsonlSessionPersistence, { root })
  return ctx
}

describe('llm/fallback persistence', () => {
  it('AC-12 round-trips the event through JSONL with llm-fallback unmounted and derives no message', async () => {
    const ctx = await backend()
    try {
      const session = ctx.sessions.create(SessionId('fallback-jsonl'))
      const handle = await ctx.sessionPersistence.create(session.header)
      session.append('turn/start', { turn: 1 })
      session.append('step/start', { turn: 1, step: 1 })
      session.append('request/header', { header: { config: { provider: 'p', model: 'm' } }, reason: 'initial' })
      const event = session.append('llm/fallback', {
        fallbackId: FallbackId('fallback-jsonl-episode'),
        phase: 'switched',
        turn: 1,
        step: 1,
        from: { provider: 'p', model: 'm' },
        to: { provider: 'f', model: 'fm' },
        primary: { provider: 'p', model: 'm' },
        failure: { message: 'slow down', code: 'RATE_LIMIT', status: 429 },
        cooldownUntil: 1_300_000,
        skipped: [{ route: { provider: 'g', model: 'gm' }, reason: 'unroutable' }],
      })

      expect(session.deriveMessages()).toEqual([])
      await ctx.sessions.flush(session)
      await handle.close()
      const reader = await ctx.sessionPersistence.open(session.id, 'read')
      try {
        const loaded = await reader.read()
        expect(loaded.events.find(item => item.type === 'llm/fallback')).toEqual(event)
      } finally {
        await reader.close()
      }
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('AC-12 keeps serving the last logged route when the log is reopened without llm-fallback', async () => {
    const h = await harness([rateLimit(), text('from f'), text('still f')], {
      config: { chain: [{ provider: 'f', model: 'fm' }] },
      now: () => 0,
    })
    try {
      const agent = await agentOnPrimary(h, 'ac-12-unmounted')
      await h.fiber.dispose()
      await turn(agent, 'without the plugin')

      expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'f', 'f'])
    } finally {
      await h.dispose()
    }
  })
})
