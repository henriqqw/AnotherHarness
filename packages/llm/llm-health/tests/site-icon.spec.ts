import { describe, expect, it, vi } from 'vitest'
import { SITE_ICON_MAX_BYTES, sniffIconType } from '../src/index.ts'
import { hang, listing, mount, stubFetch } from './harness.ts'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const ICO = new Uint8Array([0, 0, 1, 0, 1, 0, 16, 16])
const SVG = '<?xml version="1.0"?>\n<!-- mark -->\n<!DOCTYPE svg>\n<svg xmlns="http://www.w3.org/2000/svg"/>'
const ORIGIN = 'https://api.acme.test'

async function mountIcon(reply: Parameters<typeof stubFetch>[0], origins: Record<string, string> = { acme: ORIGIN }) {
  const recorded = stubFetch(reply)
  const mounted = await mount({ acme: listing(ORIGIN), bare: undefined, combo: undefined }, { timeoutMs: 1000 }, origins)
  const fetchIcon = (provider = 'acme', signal = new AbortController().signal) =>
    mounted.service.siteIcon({ provider }, signal)
  return { ...recorded, ...mounted, fetchIcon }
}

describe('providerHealth.siteIcon', () => {
  it('AC-17 sends one credential-free GET for /favicon.ico and returns a PNG data URI', async () => {
    const { requests, fetchIcon } = await mountIcon(() => new Response(PNG))
    const { icon } = await fetchIcon()
    expect(icon).toBe(`data:image/png;base64,${Buffer.from(PNG).toString('base64')}`)
    expect(requests).toHaveLength(1)
    expect(requests[0]?.url).toBe(`${ORIGIN}/favicon.ico`)
    expect(requests[0]?.method).toBe('GET')
    expect(Object.keys(requests[0]?.headers ?? {})).toEqual(['user-agent'])
  })

  it('AC-17 accepts ICO and SVG, following same-origin redirects', async () => {
    const { fetchIcon } = await mountIcon(url => url.endsWith('/favicon.ico')
      ? new Response(null, { status: 301, headers: { location: '/static/icon' } })
      : new Response(url.endsWith('/static/icon') ? ICO : SVG))
    expect((await fetchIcon()).icon).toMatch(/^data:image\/x-icon;base64,/u)
    expect(sniffIconType(new TextEncoder().encode(SVG))).toBe('image/svg+xml')
    expect(sniffIconType(new TextEncoder().encode('<svg>'))).toBe('image/svg+xml')
  })

  it('AC-17 refuses other formats', async () => {
    const { fetchIcon } = await mountIcon(() => new Response('<html><body/></html>'))
    await expect(fetchIcon()).rejects.toMatchObject({ code: 'provider-icon/unsupported', details: { provider: 'acme' } })
    expect(sniffIconType(new Uint8Array([0, 0, 1, 0, 0, 0]))).toBeUndefined()
    expect(sniffIconType(new Uint8Array([0, 0, 1]))).toBeUndefined()
    expect(sniffIconType(new TextEncoder().encode('<?xml version="1.0"'))).toBeUndefined()
    expect(sniffIconType(new TextEncoder().encode('<svgfoo/>'))).toBeUndefined()
  })

  it('AC-17 refuses an icon larger than 64 KB', async () => {
    const { fetchIcon } = await mountIcon(() => new Response(new Uint8Array(SITE_ICON_MAX_BYTES + 1)))
    await expect(fetchIcon()).rejects.toMatchObject({
      code: 'provider-icon/too-large', details: { provider: 'acme', maxBytes: 65_536 },
    })
  })

  it('AC-17 treats a missing icon, a cross-origin redirect, or a redirect loop as not found', async () => {
    const missing = await mountIcon(() => new Response('', { status: 404 }))
    await expect(missing.fetchIcon()).rejects.toMatchObject({ code: 'provider-icon/not-found', details: { status: 404 } })
    const away = await mountIcon(() => new Response(null, { status: 302, headers: { location: 'https://cdn.example.test/i.png' } }))
    await expect(away.fetchIcon()).rejects.toMatchObject({ code: 'provider-icon/not-found' })
    const broken = await mountIcon(() => new Response(null, { status: 302, headers: { location: 'http://[' } }))
    await expect(broken.fetchIcon()).rejects.toMatchObject({ code: 'provider-icon/not-found' })
    const loop = await mountIcon(() => new Response(null, { status: 307, headers: { location: '/favicon.ico' } }))
    await expect(loop.fetchIcon()).rejects.toMatchObject({ code: 'provider-icon/not-found' })
    expect(loop.requests).toHaveLength(4)
    const bare = await mountIcon(() => new Response(null, { status: 304 }))
    await expect(bare.fetchIcon()).rejects.toMatchObject({ code: 'provider-icon/not-found', details: { status: 304 } })
  })

  it('AC-17 reports a failed or slow site as unreachable', async () => {
    const refused = await mountIcon(() => Promise.reject(new TypeError('fetch failed')))
    await expect(refused.fetchIcon()).rejects.toMatchObject({ code: 'provider-icon/unreachable', details: { timedOut: false } })
    const cut = await mountIcon(() => new Response(new ReadableStream({ start(controller) { controller.error(new Error('reset')) } })))
    await expect(cut.fetchIcon()).rejects.toMatchObject({ code: 'provider-icon/unreachable', details: { timedOut: false } })
    vi.useFakeTimers()
    const slow = await mountIcon((_url, init) => hang(init))
    const pending = slow.fetchIcon().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await pending).toMatchObject({ code: 'provider-icon/unreachable', details: { timedOut: true } })
  })

  it('AC-17 fails a cancelled fetch with gateway/cancelled', async () => {
    const { fetchIcon, requests } = await mountIcon((_url, init) => hang(init))
    const controller = new AbortController()
    const pending = fetchIcon('acme', controller.signal)
    await vi.waitFor(() => { expect(requests).toHaveLength(1) })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'gateway/cancelled' })
  })

  it('AC-17 refuses an unknown or virtual route, and a route without a site', async () => {
    const { fetchIcon, requests } = await mountIcon(() => new Response(PNG))
    await expect(fetchIcon('missing')).rejects.toMatchObject({ code: 'provider-health/unknown-provider' })
    await expect(fetchIcon('combo')).rejects.toMatchObject({ code: 'provider-health/unknown-provider' })
    await expect(fetchIcon('bare')).rejects.toMatchObject({ code: 'provider-icon/not-found', details: { provider: 'bare' } })
    expect(requests).toHaveLength(0)
  })
})
