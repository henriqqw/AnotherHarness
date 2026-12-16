import { describe, expect, it } from 'vitest'
import type { SessionEvent } from '@squidharness/squid-session'
import { applyFallbackEvent, ComboId, FallbackId, fallbackView, llmFallbackProjection, routeKey } from '../src/index.ts'
import type { LlmComboEventData, LlmFallbackEventData } from '../src/types.ts'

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

  function comboEvent(data: Partial<LlmComboEventData>): SessionEvent {
    const payload: LlmComboEventData = { comboId: ComboId('work'), phase: 'routed', turn: 1, step: 1, to: P, skipped: [], ...data }
    // Fold inputs need only the discriminant and payload.
    return { type: 'llm/combo', data: payload } as SessionEvent
  }

  it('folds combo routing, switches, and exhaustion with the earliest return time, at state version 2', () => {
    expect(llmFallbackProjection.stateVersion).toBe(2)
    const routed = applyFallbackEvent({ cooldowns: { [routeKey(G)]: 50, [routeKey(F)]: 40 } }, comboEvent({
      skipped: [{ route: G, reason: 'cooling' }, { route: F, reason: 'cooling' }, { route: P, reason: 'unroutable' }],
    }))
    expect(routed.combo).toEqual({ id: 'work', route: P, returnAt: 40 })
    const switched = applyFallbackEvent(routed, comboEvent({
      phase: 'switched',
      from: P,
      to: G,
      cooldownUntil: 30,
      skipped: [{ route: P, reason: 'cooling' }, { route: { provider: 'x', model: 'unknown' }, reason: 'cooling' }],
    }))
    expect(switched).toEqual({
      combo: { id: 'work', route: G, returnAt: 30 },
      cooldowns: { [routeKey(G)]: 50, [routeKey(F)]: 40, [routeKey(P)]: 30 },
    })
    const exhausted = applyFallbackEvent(switched, comboEvent({ phase: 'exhausted', skipped: [] }))
    expect(exhausted).toEqual({ ...switched, combo: { id: 'work', route: G } })
    const otherCombo = applyFallbackEvent(exhausted, comboEvent({ comboId: ComboId('quick'), phase: 'exhausted', skipped: [] }))
    expect(otherCombo.combo).toEqual({ id: 'quick' })
    // `model/selection` is declared by the session controller, outside this package's dependencies.
    const selected = applyFallbackEvent(otherCombo, { type: 'model/selection', data: P } as never)
    expect(selected).toEqual({ cooldowns: otherCombo.cooldowns })
  })

  it('reuses the combo view while the combo and the episode view are unchanged', () => {
    const state = applyFallbackEvent({ cooldowns: {} }, comboEvent({}))
    const view = fallbackView(state)
    expect(view).toEqual({ combo: { id: 'work', route: P } })
    expect(fallbackView({ ...state })).toBe(view)
    expect(fallbackView(applyFallbackEvent(state, comboEvent({ to: F })))).not.toBe(view)
  })
})
