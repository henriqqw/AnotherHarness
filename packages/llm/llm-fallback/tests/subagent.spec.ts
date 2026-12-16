import { afterEach, describe, expect, it } from 'vitest'
import { SessionId } from '@squidharness/squid-session'
import { routeKey } from '../src/index.ts'
import { agentOnPrimary, comboEvents, fallbackEvents, harness, rateLimit, text, turn, type Harness } from './harness.ts'

const NOW = 1_000_000

let h: Harness | undefined

afterEach(async () => {
  await h?.dispose()
  h = undefined
})

describe('subagent Sessions', () => {
  it('AC-10 keeps a child switch and its cooldowns out of the parent Session', async () => {
    h = await harness([text('parent'), rateLimit(), text('child on f'), text('parent again')], {
      config: { chain: [{ provider: 'f', model: 'fm' }] },
      now: () => NOW,
    })
    const parent = await agentOnPrimary(h, 'ac-10-parent')
    const child = await h.ctx.agentLoop.create(SessionId('ac-10-child'), { ...parent.options })
    await turn(child, 'delegated')
    await turn(parent, 'continue')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'p', 'f', 'p'])
    expect(fallbackEvents(child).map(event => event.phase)).toEqual(['switched'])
    expect(fallbackEvents(parent)).toEqual([])
    expect(h.ctx.sessionProjections.stateOf(parent.session, 'llmFallback')).toEqual({ cooldowns: {} })
  })

  it('AC-10 gives a fork child the parent fallback state through its seeded log', async () => {
    h = await harness([rateLimit(), text('parent on f')], {
      config: { chain: [{ provider: 'f', model: 'fm' }] },
      now: () => NOW,
    })
    const parent = await agentOnPrimary(h, 'ac-10-fork-parent')
    const fork = h.ctx.sessions.fork(parent.session, undefined, SessionId('ac-10-fork-child'))

    expect(h.ctx.sessionProjections.stateOf(fork, 'llmFallback')).toEqual({
      primary: { provider: 'p', model: 'm' },
      active: { route: { provider: 'f', model: 'fm' }, fallbackId: fallbackEvents(parent)[0]?.fallbackId, turn: 1 },
      cooldowns: { [routeKey({ provider: 'p', model: 'm' })]: NOW + 300_000 },
    })
  })

  it('AC-16 continues the combo in a fork child and starts a non-fork child on the serving entry', async () => {
    h = await harness([text('parent on a'), rateLimit(), text('fork on b'), rateLimit(), text('child on g')], {
      config: {
        combos: [{ id: 'work', name: 'Work', entries: [{ provider: 'p', model: 'a' }, { provider: 'f', model: 'b' }] }],
        chain: [{ provider: 'g', model: 'gm' }],
      },
      now: () => NOW,
    })
    const parent = await h.ctx.agentLoop.create(SessionId('ac-16-parent'), { provider: 'combo', model: 'work' })
    await turn(parent, 'go')
    const seeded = h.ctx.sessions.fork(parent.session, undefined, SessionId('ac-16-fork'))
    expect(h.ctx.sessionProjections.stateOf(seeded, 'llmFallback')?.combo).toEqual({ id: 'work', route: { provider: 'p', model: 'a' } })
    const { agent: fork } = await h.ctx.agents.create({
      sessionId: SessionId('ac-16-fork-agent'),
      seed: parent.session.snapshotEvents(),
      agentOptions: { provider: 'combo', model: 'work' },
    })
    await turn(fork, 'forked')
    const child = await h.ctx.agentLoop.create(SessionId('ac-16-child'), { provider: 'p', model: 'a' })
    await turn(child, 'delegated')

    expect(h.adapter.requests.map(request => `${request.provider}/${request.model}`))
      .toEqual(['p/a', 'p/a', 'f/b', 'p/a', 'g/gm'])
    expect(comboEvents(fork).map(event => event.phase)).toEqual(['routed', 'switched'])
    expect(comboEvents(parent).map(event => event.phase)).toEqual(['routed'])
    expect(comboEvents(child)).toEqual([])
    expect(fallbackEvents(child).map(event => event.phase)).toEqual(['switched'])
    expect(h.ctx.sessionProjections.stateOf(parent.session, 'llmFallback')?.cooldowns).toEqual({})
  })
})
