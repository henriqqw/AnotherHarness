/**
 * Client-namespace projection of the GitHub connector: a pure re-export of the
 * package's types outlet, so Client code names the `githubConnector` status,
 * sign-in events, and failure codes without importing Host values.
 *
 * @module @squidharness/squid-api-github-connector/client
 */

export type * from './types.ts'
