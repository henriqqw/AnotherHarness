/**
 * Pure fallback policy: which failures start a fallback and how long the
 * failed route cools, plus exact-route identity helpers.
 *
 * @module @squidharness/squid-llm-fallback/policy
 */

import type { LlmFailure } from '@squidharness/squid-llm/types'
import type { FallbackRoute } from './types.ts'

/** The Config values one cooldown decision reads. */
export interface FallbackCooldownPolicy {
  /** Failure codes that start a fallback. */
  readonly codes: readonly string[]
  /** Cooldown in milliseconds when the provider names no valid delay. */
  readonly defaultCooldownMs: number
  /** Upper bound in milliseconds for any cooldown. */
  readonly maxCooldownMs: number
}

/**
 * Decide whether a failure starts a fallback and when the failed route may be
 * tried again. A provider delay that is not a positive finite number counts as
 * absent, so the default cooldown applies; every cooldown is clamped to
 * `[0, maxCooldownMs]`, which also bounds a default above the maximum.
 * @param failure - the failed request's normalized failure.
 * @param policy - the decision's Config snapshot.
 * @param now - the decision time in epoch milliseconds.
 * @returns the cooldown end in epoch milliseconds, or `undefined` when the code is not configured.
 */
export function fallbackCooldownUntil(
  failure: LlmFailure,
  policy: FallbackCooldownPolicy,
  now: number,
): number | undefined {
  if (!policy.codes.includes(failure.code)) return undefined
  const retryAfter = failure.providerRetryAfterMs
  const delay = retryAfter !== undefined && Number.isFinite(retryAfter) && retryAfter > 0
    ? retryAfter
    : policy.defaultCooldownMs
  return now + Math.min(Math.max(delay, 0), policy.maxCooldownMs)
}

/**
 * Key one exact provider/model route; reasoning effort does not change the route.
 * @param route - the route to key.
 * @returns a collision-free string key.
 */
export function routeKey(route: Pick<FallbackRoute, 'provider' | 'model'>): string {
  return JSON.stringify([route.provider, route.model])
}

/**
 * Compare two routes by provider and model.
 * @param left - one route.
 * @param right - the other route.
 * @returns whether both name the same provider/model pair.
 */
export function sameRoute(
  left: Pick<FallbackRoute, 'provider' | 'model'>,
  right: Pick<FallbackRoute, 'provider' | 'model'>,
): boolean {
  return left.provider === right.provider && left.model === right.model
}
