/**
 * Client-namespace projection of the provider health check: a pure re-export
 * of the package's types outlet, so client code names the `providerHealth`
 * requests and results without importing Host values.
 *
 * @module @anotherharness/ah-llm-health/client
 */

export type * from './types.ts'
