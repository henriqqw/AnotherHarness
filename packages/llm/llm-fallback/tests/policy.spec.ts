import { describe, expect, it } from 'vitest'
import { fallbackCooldownUntil, routeKey, sameRoute } from '../src/policy.ts'

const policy = { codes: ['RATE_LIMIT', 'QUOTA'], defaultCooldownMs: 300_000, maxCooldownMs: 3_600_000 }
const NOW = 1_000

describe('fallbackCooldownUntil', () => {
  it('AC-8 returns undefined for a code outside the configured codes', () => {
    expect(fallbackCooldownUntil({ message: 'no', code: 'AUTH' }, policy, NOW)).toBeUndefined()
  })

  it('uses the provider delay when it is a positive finite number', () => {
    expect(fallbackCooldownUntil({ message: 'slow', code: 'RATE_LIMIT', providerRetryAfterMs: 42_000 }, policy, NOW))
      .toBe(NOW + 42_000)
  })

  it.each([undefined, 0, -5, Number.NaN, Number.POSITIVE_INFINITY])(
    'treats a provider delay of %s as absent and applies the default',
    (providerRetryAfterMs) => {
      const failure = providerRetryAfterMs === undefined
        ? { message: 'slow', code: 'QUOTA' }
        : { message: 'slow', code: 'QUOTA', providerRetryAfterMs }
      expect(fallbackCooldownUntil(failure, policy, NOW)).toBe(NOW + 300_000)
    },
  )

  it('clamps a provider delay to the maximum', () => {
    expect(fallbackCooldownUntil({ message: 'slow', code: 'QUOTA', providerRetryAfterMs: 9e9 }, policy, NOW))
      .toBe(NOW + 3_600_000)
  })

  it('clamps a default above the maximum', () => {
    expect(fallbackCooldownUntil({ message: 'slow', code: 'QUOTA' }, { ...policy, defaultCooldownMs: 9e9 }, NOW))
      .toBe(NOW + 3_600_000)
  })
})

describe('route identity', () => {
  it('ignores reasoning effort and keeps provider and model apart', () => {
    expect(sameRoute({ provider: 'a', model: 'b' }, { provider: 'a', model: 'b' })).toBe(true)
    expect(sameRoute({ provider: 'a', model: 'b' }, { provider: 'a', model: 'c' })).toBe(false)
    expect(routeKey({ provider: 'a/b', model: 'c' })).not.toBe(routeKey({ provider: 'a', model: 'b/c' }))
  })
})
