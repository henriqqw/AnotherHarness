/**
 * Claude.ai account pool management for the SQUID Zen seam. Maintains a pool
 * of accounts and selects the next account for each request using the
 * configured rotation strategy.
 *
 * ```yaml
 * - id: zen-pool
 *   name: '@squidharness/squid-zen-pool'
 *   config:
 *     maxAccounts: 10
 *     rotationStrategy: 'least-used'
 * ```
 *
 * @module @squidharness/squid-zen-pool
 */
import type {} from '@squidharness/cordis-plugin-loader'

import type { Context } from '@squidharness/cordis'
import z from '@squidharness/schemastery'

export type RotationStrategy = 'least-used' | 'round-robin'

export interface Config {
  maxAccounts: number
  rotationStrategy: RotationStrategy
}

export const name = 'zen-pool'
export const inject = [] as const

export const Config: z<Config> = z.object({
  maxAccounts: z.number().step(1).min(1).default(10),
  rotationStrategy: z.union(['least-used', 'round-robin'] as const).default('least-used'),
})

export function apply(ctx: Context, _config: Config): void {
  ctx.logger.info('zen-pool: account pool manager mounted (stub)')
}
