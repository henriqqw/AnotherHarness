import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@squidharness/cordis'
import SessionStore, { SessionId, type SessionEvent } from '@squidharness/squid-session'
import JsonlSessionPersistence from '@squidharness/squid-session-persistence-jsonl'
import { ComboId, FallbackId } from '@squidharness/squid-llm-fallback'
import type {} from '../src/index.ts'
import { agentOnPrimary, comboEvents, harness, rateLimit, text, turn } from './harness.ts'

const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function backend(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  const root = await mkdtemp(join(tmpdir(), 'squid-llm-fallback-jsonl-'))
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

  it('AC-15 round-trips llm/combo and a combo selection through JSONL and derives no message', async () => {
    const ctx = await backend()
    try {
      const session = ctx.sessions.create(SessionId('combo-jsonl'))
      const handle = await ctx.sessionPersistence.create(session.header)
      // `model/selection` is declared by the session controller, outside this package's dependencies.
      const selection = Reflect.apply(session.append.bind(session), undefined, ['model/selection', { provider: 'combo', model: 'work' }]) as SessionEvent
      session.append('turn/start', { turn: 1 })
      session.append('step/start', { turn: 1, step: 1 })
      const routed = session.append('llm/combo', {
        comboId: ComboId('work'),
        phase: 'routed',
        turn: 1,
        step: 1,
        to: { provider: 'p', model: 'a' },
        skipped: [{ route: { provider: 'g', model: 'gm' }, reason: 'cooling' }],
      })
      session.append('request/header', { header: { config: { provider: 'p', model: 'a' } }, reason: 'initial' })
      const switched = session.append('llm/combo', {
        comboId: ComboId('work'),
        phase: 'switched',
        turn: 1,
        step: 1,
        from: { provider: 'p', model: 'a' },
        to: { provider: 'f', model: 'b' },
        failure: { message: 'slow down', code: 'RATE_LIMIT', status: 429 },
        cooldownUntil: 1_300_000,
        skipped: [{ route: { provider: 'p', model: 'a' }, reason: 'cooling' }],
      })

      expect(session.deriveMessages()).toEqual([])
      await ctx.sessions.flush(session)
      await handle.close()
      const reader = await ctx.sessionPersistence.open(session.id, 'read')
      try {
        const loaded = await reader.read()
        expect(loaded.events.filter(item => item.type === 'llm/combo')).toEqual([routed, switched])
        expect(loaded.events.find(item => (item.type as string) === 'model/selection')).toEqual(selection)
      } finally {
        await reader.close()
      }
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('AC-15 fails a combo request with NO_ADAPTER and sends nothing once llm-fallback is unmounted', async () => {
    const h = await harness([text('on a')], { config: { combos: [{ id: 'work', name: 'Work', entries: [{ provider: 'p', model: 'a' }] }] } })
    try {
      const agent = await h.ctx.agentLoop.create(SessionId('ac-15-unmounted'), { provider: 'combo', model: 'work' })
      await h.fiber.dispose()
      await turn(agent, 'without the plugin')

      expect(h.adapter.requests).toEqual([])
      expect(comboEvents(agent)).toEqual([])
      expect(agent.session.snapshotEvents().at(-1)).toMatchObject({
        type: 'turn/end',
        data: { reason: { kind: 'error', error: { code: 'NO_ADAPTER' } } },
      })
    } finally {
      await h.dispose()
    }
  })
})
