/**
 * TypeScript client SDK for the SQUID runtime: spawn the
 * same-version `squid --profile sdk` runtime as a subprocess and drive agent
 * turns over stdio JSON-RPC. `SQUID` is the high-level run API;
 * `HarnessClient` is the lower-level protocol client. A pure library — it
 * registers nothing on a Cordis context; named profiles and ordered patch
 * files customize the runtime process it spawns.
 *
 * @module @squidharness/squid-sdk-client
 */

export { SQUID, HarnessSession, validatedSessionEvent } from './api.ts'
export type { RunOptions } from './api.ts'
export {
  HarnessClient,
  RequestTimeoutError,
  SdkProtocolError,
  TransportClosedError,
} from './client.ts'
export type { NotificationSubscription } from './client.ts'
export { JsonRpcResponseError } from '@squidharness/squid-sdk-protocol'
export type {
  ContentBlock,
  SdkPromptContentBlock,
  SQUIDOptions,
  HarnessClientOptions,
  HarnessNotification,
  NotificationFilter,
  RunResult,
} from './types.ts'
