/**
 * Fetch a provider's own site icon on the user's click: one credential-free
 * `GET {origin}/favicon.ico`, at most three same-origin redirects, a 64 KB
 * ceiling, and a format sniffed from the bytes. The result is returned as a
 * data URI; the Host keeps no copy.
 *
 * @module @squidharness/squid-llm-health/site-icon
 */

import { attributionHeaders, readBoundedBody } from '@squidharness/squid-llm'
import { RemoteError } from '@squidharness/squid-typert-protocol'
import { discardBody } from './probe.ts'

/** Largest icon accepted, in bytes. */
export const SITE_ICON_MAX_BYTES = 64 * 1024

/** Same-origin redirects followed before the fetch gives up. */
const MAX_REDIRECTS = 3

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Markup an SVG document may open with before its root element: opener and closer. */
const PROLOG: readonly (readonly [string, string])[] = [['<?', '?>'], ['<!--', '-->'], ['<!', '>']]

/** Inputs of one icon fetch. */
export interface SiteIconOptions {
  /** Route named in error details. */
  readonly provider: string
  /** Milliseconds for the whole fetch, redirects and body included. */
  readonly timeoutMs: number
  /** Caller cancellation. */
  readonly signal: AbortSignal
}

function isPng(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)
}

/** An ICO header: reserved 0, type 1, and at least one image. */
function isIco(bytes: Uint8Array): boolean {
  return bytes.length >= 6 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0
    && (bytes[4] !== 0 || bytes[5] !== 0)
}

/** Whether the document's root element is `svg`, after any XML declaration, comments, and doctype. */
function isSvg(bytes: Uint8Array): boolean {
  let text = new TextDecoder('utf-8', { fatal: false }).decode(bytes).trimStart()
  for (;;) {
    const prolog = PROLOG.find(([opener]) => text.startsWith(opener))
    if (prolog === undefined) return /^<svg[\s/>]/u.test(text)
    const end = text.indexOf(prolog[1])
    if (end < 0) return false
    text = text.slice(end + prolog[1].length).trimStart()
  }
}

/**
 * Name the image type of the icon bytes.
 * @param bytes - the icon as served.
 * @returns the data-URI media type, or `undefined` for anything but PNG, ICO, or SVG.
 */
export function sniffIconType(bytes: Uint8Array): string | undefined {
  if (isPng(bytes)) return 'image/png'
  if (isIco(bytes)) return 'image/x-icon'
  if (isSvg(bytes)) return 'image/svg+xml'
  return undefined
}

/**
 * Fetch the site icon at one origin.
 * @param origin - the route's endpoint origin.
 * @param options - route, timeout, and cancellation.
 * @returns the icon as a base64 data URI.
 * @throws RemoteError `provider-icon/not-found`, `provider-icon/unsupported`,
 *   `provider-icon/too-large`, `provider-icon/unreachable`, or `gateway/cancelled`.
 */
export async function fetchSiteIcon(origin: string, options: SiteIconOptions): Promise<string> {
  const { provider } = options
  const deadline = new AbortController()
  const timer = setTimeout(() => { deadline.abort() }, options.timeoutMs)
  const signal = AbortSignal.any([options.signal, deadline.signal])
  const fail = (): never => {
    if (options.signal.aborted) throw new RemoteError('gateway/cancelled', 'the site icon fetch was cancelled', {})
    throw new RemoteError('provider-icon/unreachable', `could not reach the site of provider "${provider}"`, {
      provider, timedOut: deadline.signal.aborted,
    })
  }
  try {
    let url = new URL('/favicon.ico', origin)
    for (let redirects = 0; ; redirects += 1) {
      let response: Response
      try {
        response = await fetch(url, { method: 'GET', headers: attributionHeaders(), signal, redirect: 'manual' })
      } catch (_error: unknown) {
        return fail()
      }
      const location = response.headers.get('location')
      if (response.status >= 300 && response.status < 400 && location !== null) {
        discardBody(response)
        const next = URL.canParse(location, url) ? new URL(location, url) : undefined
        if (next === undefined || next.origin !== origin || redirects >= MAX_REDIRECTS) {
          throw new RemoteError('provider-icon/not-found', `the site of provider "${provider}" redirects its icon away`, { provider })
        }
        url = next
        continue
      }
      if (response.status < 200 || response.status >= 300) {
        discardBody(response)
        throw new RemoteError('provider-icon/not-found', `the site of provider "${provider}" has no icon`, {
          provider, status: response.status,
        })
      }
      let bytes: Uint8Array | undefined
      try {
        bytes = await readBoundedBody(response, SITE_ICON_MAX_BYTES)
      } catch (_error: unknown) {
        return fail()
      }
      if (bytes === undefined) {
        throw new RemoteError('provider-icon/too-large', `the icon of provider "${provider}" is larger than 64 KB`, {
          provider, maxBytes: SITE_ICON_MAX_BYTES,
        })
      }
      const type = sniffIconType(bytes)
      if (type === undefined) {
        throw new RemoteError('provider-icon/unsupported', `the icon of provider "${provider}" is not a PNG, ICO, or SVG`, { provider })
      }
      return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`
    }
  } finally {
    clearTimeout(timer)
  }
}
