/**
 * Pure types of the provider health check: the `providerHealth` Remote
 * requests and results and its error details. Free of host-side value imports,
 * so `./types` serves Host consumers and `./client` serves client aggregates
 * from one declaration.
 *
 * @module @squidharness/squid-llm-health/types
 */

declare module '@squidharness/squid-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The route is not registered, or is virtual and has no endpoint of its own. */
    'provider-health/unknown-provider': { readonly provider: string }
    /** The provider's site served no icon at `/favicon.ico` on its own origin. */
    'provider-icon/not-found': { readonly provider: string; readonly status?: number }
    /** The site answered with bytes that are not a PNG, ICO, or SVG. */
    'provider-icon/unsupported': { readonly provider: string }
    /** The icon is larger than the byte ceiling. */
    'provider-icon/too-large': { readonly provider: string; readonly maxBytes: number }
    /** The site could not be reached, or did not answer within the timeout. */
    'provider-icon/unreachable': { readonly provider: string; readonly timedOut: boolean }
  }
}

/**
 * What one check found:
 * - `ok`: the endpoint answered; `latencyMs` runs from send to response
 *   headers, `modelCount` is set for a model listing, and `keyVerified` is
 *   false when no key was sent or the endpoint answers without checking it;
 * - `auth`: the key was rejected (`status`), or none is stored (no `status`);
 * - `rate-limited`: the provider answered 429, with its requested delay when it gave one;
 * - `unreachable`: the request failed before a reply, or timed out;
 * - `unverifiable`: the route has no token-free check (no `status`), or its endpoint has no listing (404, 405);
 * - `error`: any other status, or a 2xx reply that could not be read.
 */
export type ProviderCheckResult =
  | { kind: 'ok'; latencyMs: number; modelCount?: number; keyVerified: boolean }
  | { kind: 'auth'; status?: number }
  | { kind: 'rate-limited'; retryAfterMs?: number }
  | { kind: 'unreachable'; timedOut: boolean }
  | { kind: 'unverifiable'; status?: number }
  | { kind: 'error'; status: number }

/** One route's check; it carries no header, credential, URL, or body. */
export interface ProviderCheck {
  /** Provider route that was checked. */
  provider: string
  /** Host epoch milliseconds when the result was settled. */
  checkedAt: number
  /** What the check found. */
  result: ProviderCheckResult
}

/** `providerHealth.check` request. */
export interface ProviderCheckRequest {
  /** Registered, non-virtual provider route to check. */
  provider: string
}

/** `providerHealth.checkAll` request; it takes no fields. */
export type ProviderCheckAllRequest = Record<string, never>

/** `providerHealth.siteIcon` request. */
export interface SiteIconRequest {
  /** Registered provider route whose endpoint origin serves the icon. */
  provider: string
}

/** `providerHealth.siteIcon` result. */
export interface SiteIcon {
  /** `data:image/png`, `data:image/x-icon`, or `data:image/svg+xml` base64 URI; the Host does not store it. */
  icon: string
}
