import { afterEach, describe, expect, it } from 'vitest'
import { SessionId } from '@anotherharness/ah-session'
import { routeKey } from '../src/index.ts'
import { agentOnPrimary, fallbackEvents, harness, rateLimit, text, turn, type Harness } from './harness.ts'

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
})
