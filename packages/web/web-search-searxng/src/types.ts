/**
 * Wire types for the SearXNG JSON search API (`GET /search?format=json`),
 * limited to the fields the provider validates and reads. Types only: the
 * provider checks every body against them before mapping it.
 * SearXNG docs: https://searxng.github.io/searxng/dev/search_api.html
 * @module @squidharness/squid-web-search-searxng/types
 */

/**
 * One entry of SearXNG's `results[]`. Each field is a string, `null`, or
 * absent; an entry without a non-blank `url` and `content` produces no source.
 */
export interface SearXNGResult {
  /** Canonical URL of the result. */
  readonly url?: string | null | undefined
  /** Page title. */
  readonly title?: string | null | undefined
  /** Snippet / summary text extracted by the engine. */
  readonly content?: string | null | undefined
  /** ISO-8601 publication date, when the engine supplies one. */
  readonly publishedDate?: string | null | undefined
}

/** Top-level SearXNG JSON response envelope. */
export interface SearXNGResponse {
  /** Search results; SearXNG always sends the array, possibly empty. */
  readonly results: readonly SearXNGResult[]
  /** Direct answers; only non-blank string entries are read. */
  readonly answers?: readonly unknown[] | undefined
}
