/**
 * Typed failures shared by subagent service and provider operations.
 *
 * @module @squidharness/squid-subagent
 */

import { HarnessError } from '@squidharness/squid-llm'

/** Typed failure for the subagent seam. */
export class SubagentError extends HarnessError {
  constructor(message: string, code: string, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'SubagentError'
  }
}
