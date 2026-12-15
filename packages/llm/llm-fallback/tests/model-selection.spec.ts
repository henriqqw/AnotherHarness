import { afterEach, describe, expect, it } from 'vitest'
import { installModelSelection } from '@anotherharness/ah-agent'
import type { Agent, ModelSelection, ModelSelectionRef } from '@anotherharness/ah-agent'
import { SessionId } from '@anotherharness/ah-session'
import { routeKey } from '../src/index.ts'
import { eventTypes, harness, rateLimit, text, turn, type Harness } from './harness.ts'

const NOW = 1_000_000

let h: Harness | undefined

afterEach(async () => {
  await h?.dispose()
  h = undefined
})

/**
 * Install the Session-local selection the way the session controller does:
 * a pending pick wins, otherwise the last logged request header.
 * @param agent - the agent.
 * @returns the select command.
 */
function controllerSelection(agent: Agent): (selection: ModelSelection) => void {
  let picked: ModelSelection | undefined
  const ref: ModelSelectionRef = {
    get current(): ModelSelection | undefined {
      if (picked !== undefined) return picked
      const logged = agent.session.requestHeader()?.config
      return logged === undefined ? undefined : { provider: logged.provider, model: logged.model }
    },
    set current(next: ModelSelection | undefined) {
      picked = next
    },
    assembled: undefined,
  }
  installModelSelection(agent.ctx, ref)
  return (selection) => {
    // `model/selection` is declared by the session controller, outside this package's dependencies.
    Reflect.apply(agent.session.append.bind(agent.session), undefined, ['model/selection', selection])
    picked = selection
  }
}

describe('explicit model selection', () => {
  it('AC-6 ends the episode, keeps cooldowns, and serves the selected model even while it cools', async () => {
    h = await harness([rateLimit(), text('from f'), text('on p again')], {
      config: { chain: [{ provider: 'f', model: 'fm' }] },
      now: () => NOW,
    })
    const agent = await h.ctx.agentLoop.create(SessionId('ac-6'), { provider: 'p', model: 'm' })
    const select = controllerSelection(agent)
    await turn(agent, 'go')
    const before = h.ctx.sessionProjections.stateOf(agent.session, 'llmFallback')
    expect(before?.active?.route).toEqual({ provider: 'f', model: 'fm' })

    select({ provider: 'p', model: 'm' })
    const after = h.ctx.sessionProjections.stateOf(agent.session, 'llmFallback')
    expect(after).toEqual({ cooldowns: { [routeKey({ provider: 'p', model: 'm' })]: NOW + 300_000 } })
    await turn(agent, 'back to p')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'f', 'p'])
    expect(eventTypes(agent).filter(type => type === 'model/selection')).toHaveLength(1)
  })

  it('AC-6 never writes a selection or the default model while switching and restoring', async () => {
    let clock = NOW
    h = await harness([rateLimit(), text('from f'), text('back')], {
      config: { chain: [{ provider: 'f', model: 'fm' }] },
      now: () => clock,
    })
    const agent = await h.ctx.agentLoop.create(SessionId('ac-6-no-writes'), { provider: 'p', model: 'm' })
    controllerSelection(agent)
    await turn(agent, 'go')
    clock = NOW + 300_000
    await turn(agent, 'later')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'f', 'p'])
    expect(eventTypes(agent)).not.toContain('model/selection')
    expect(h.ctx.get('agentDefaultModel')).toBeUndefined()
  })

  it('AC-6 passes through a route another listener chose during an episode', async () => {
    h = await harness([rateLimit(), text('from f'), text('from g')], {
      config: { chain: [{ provider: 'f', model: 'fm' }] },
      now: () => NOW,
    })
    const agent = await h.ctx.agentLoop.create(SessionId('ac-6-other'), { provider: 'p', model: 'm' })
    await turn(agent, 'go')
    agent.ctx.on('agent/request', async (_payload, next) => ({ ...await next(), provider: 'g', model: 'gm' }))
    await turn(agent, 'other')

    expect(h.adapter.requests.map(request => request.provider)).toEqual(['p', 'f', 'g'])
  })
})
