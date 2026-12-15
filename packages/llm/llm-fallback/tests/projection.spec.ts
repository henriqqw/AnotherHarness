import { describe, expect, it } from 'vitest'
import type { SessionEvent } from '@anotherharness/ah-session'
import { applyFallbackEvent, FallbackId, fallbackView, routeKey } from '../src/index.ts'
import type { LlmFallbackEventData } from '../src/types.ts'

const P = { provider: 'p', model: 'm' }
const F = { provider: 'f', model: 'fm' }
const G = { provider: 'g', model: 'gm' }

function fallbackEvent(data: Partial<LlmFallbackEventData>): SessionEvent {
  const payload: LlmFallbackEventData = {
    fallbackId: FallbackId('episode'),
    phase: 'switched',
    turn: 1,
    step: 1,
    from: P,
    to: F,
    primary: P,
    cooldownUntil: 10,
    skipped: [],
    ...data,
  }
  // Fold inputs need only the discriminant and payload.
  return { type: 'llm/fallback', data: payload } as SessionEvent
}

describe('llmFallback projection', () => {
  it('folds a switch, an exhausted chain, and a restore', () => {
    const switched = applyFallbackEvent({ cooldowns: {} }, fallbackEvent({}))
    expect(switched).toEqual({
      primary: P,
      active: { route: F, fallbackId: 'episode', turn: 1 },
      cooldowns: { [routeKey(P)]: 10 },
    })
    const exhausted = applyFallbackEvent(switched, fallbackEvent({ phase: 'exhausted', from: F, cooldownUntil: 20 }))
    expect(exhausted).toEqual({ ...switched, cooldowns: { [routeKey(P)]: 10, [routeKey(F)]: 20 } })
    const restored = applyFallbackEvent(exhausted, fallbackEvent({ phase: 'restored', from: F, to: P }))
    expect(restored).toEqual({ cooldowns: exhausted.cooldowns })
  })

  it('keeps the same state for unrelated events and a selection outside an episode', () => {
    const state = { cooldowns: {} }
    expect(applyFallbackEvent(state, { type: 'turn/start', data: { turn: 1 } } as SessionEvent)).toBe(state)
    expect(applyFallbackEvent(state, { type: 'model/selection', data: P } as never)).toBe(state)
  })

  it('reuses the view while the episode and the primary cooldown are unchanged', () => {
    const state = applyFallbackEvent({ cooldowns: {} }, fallbackEvent({}))
    const view = fallbackView(state)
    expect(view).toEqual({ active: F, primary: P, primaryCooldownUntil: 10 })
    const other = { ...state, cooldowns: { ...state.cooldowns, [routeKey(G)]: 30 } }
    expect(fallbackView(other)).toBe(view)
    expect(fallbackView({ ...state, cooldowns: {} })).toEqual({ active: F, primary: P })
    expect(fallbackView({ cooldowns: {} })).toEqual({})
  })
})
