/**
 * Client-namespace projection of token-meter's browser-safe contracts and folds.
 *
 * @module @squidharness/squid-token-meter/client
 */

export type * from './projection.ts'
export { deriveTurnTokenUsage, normalizeAttemptUsage } from './turn-usage.ts'
export type { AttemptUsage, TurnTokenUsage, TurnTokenUsageRoute } from './turn-usage.ts'
