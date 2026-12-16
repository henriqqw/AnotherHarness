// @vitest-environment jsdom
/** Pixel ornament primitives and the shared frame clock (specs/client/0006). */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { frameLoopActive, SPINNER_FRAMES, subscribeFrames } from '../src/ascii-frame.ts'
import {
  BlockCursor, blockCells, BlockProgress, decodeFrame, DecodeText, PixelSkeleton, PixelSpinner, useDeferredLoading,
} from '../src/PixelMotion.tsx'

let frames: Map<number, FrameRequestCallback>
let nextFrame = 0
let reduced = false
let visibility: DocumentVisibilityState = 'visible'

function flushFrame(now: number): void {
  const pending = [...frames.values()]
  frames.clear()
  for (const callback of pending) callback(now)
}

beforeEach(() => {
  frames = new Map()
  reduced = false
  visibility = 'visible'
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }))
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
})

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('frame clock', () => {
  it('AC-2 drives every spinner from one animation frame request', () => {
    const view = render(<>{Array.from({ length: 8 }, (_, index) => <PixelSpinner key={index} />)}</>)
    expect(frames.size).toBe(1)
    flushFrame(1000)
    expect(frames.size).toBe(1)
    const shown = [...view.container.querySelectorAll<HTMLElement>('[data-pixel-spinner]')].map(spinner => spinner.dataset['frame'])
    expect(new Set(shown).size).toBe(1)
    expect(SPINNER_FRAMES).toContain(shown[0])
    view.unmount()
    expect(frameLoopActive()).toBe(false)
  })

  it('AC-1 keeps the static frame and never starts the loop under reduced motion', () => {
    reduced = true
    const view = render(<PixelSpinner />)
    expect(frames.size).toBe(0)
    expect(view.container.querySelector<HTMLElement>('[data-pixel-spinner]')!.dataset['frame']).toBe(SPINNER_FRAMES[0])
  })

  it('AC-3 stops while the document is hidden and resumes when it is shown', () => {
    const ticks: number[] = []
    const unsubscribe = subscribeFrames((tick) => { ticks.push(tick) })
    visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(frameLoopActive()).toBe(false)
    expect(frames.size).toBe(0)
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(frameLoopActive()).toBe(true)
    flushFrame(2000)
    expect(ticks).toHaveLength(1)
    unsubscribe()
  })

  it('AC-1 keeps ornament out of the element text', () => {
    const view = render(<p>Reading <PixelSpinner /></p>)
    expect(view.container.textContent).toBe('Reading ')
  })
})

describe('deferred loading', () => {
  beforeEach(() => { vi.useFakeTimers() })

  it('AC-4 never shows a load that finishes within 150ms', () => {
    const view = renderHook(({ loading }) => useDeferredLoading(loading), { initialProps: { loading: true } })
    act(() => { vi.advanceTimersByTime(120) })
    view.rerender({ loading: false })
    act(() => { vi.advanceTimersByTime(500) })
    expect(view.result.current).toBe(false)
  })

  it('AC-4 shows a slow load after 150ms and keeps it for at least 300ms', () => {
    const view = renderHook(({ loading }) => useDeferredLoading(loading), { initialProps: { loading: true } })
    act(() => { vi.advanceTimersByTime(149) })
    expect(view.result.current).toBe(false)
    act(() => { vi.advanceTimersByTime(1) })
    expect(view.result.current).toBe(true)
    act(() => { vi.advanceTimersByTime(50) })
    view.rerender({ loading: false })
    expect(view.result.current).toBe(true)
    act(() => { vi.advanceTimersByTime(249) })
    expect(view.result.current).toBe(true)
    act(() => { vi.advanceTimersByTime(1) })
    expect(view.result.current).toBe(false)
  })
})

describe('ornament primitives', () => {
  it('fills block cells in proportion and clamps out-of-range ratios', () => {
    expect(blockCells(0)).toEqual({ filled: '', empty: '□□□□□' })
    expect(blockCells(0.6)).toEqual({ filled: '■■■', empty: '□□' })
    expect(blockCells(0.01)).toEqual({ filled: '■', empty: '□□□□' })
    expect(blockCells(4)).toEqual({ filled: '■■■■■', empty: '' })
    expect(blockCells(Number.NaN)).toEqual({ filled: '', empty: '□□□□□' })
  })

  it('AC-6 exposes block progress as an accessible progressbar', () => {
    const view = render(<BlockProgress ratio={0.6} label="Context" caption="8k" />)
    const bar = view.getByRole('progressbar', { name: 'Context' })
    expect(bar.getAttribute('aria-valuenow')).toBe('60')
    expect(bar.textContent).toBe('[■■■□□]8k')
  })

  it('AC-6 announces a skeleton as one busy status with decorative items', () => {
    const view = render(<PixelSkeleton variant="turn" count={3} label="Loading session" />)
    const status = view.getByRole('status', { name: 'Loading session' })
    expect(status.getAttribute('aria-busy')).toBe('true')
    expect(status.children).toHaveLength(3)
    for (const item of status.children) expect(item.getAttribute('aria-hidden')).toBe('true')
  })

  it('renders the block cursor as decoration', () => {
    const view = render(<BlockCursor />)
    expect(view.container.firstElementChild!.getAttribute('aria-hidden')).toBe('true')
  })

  it('decodes left to right and keeps spaces', () => {
    expect(decodeFrame('ab cd', 1, 4)).toBe('ab cd')
    const half = decodeFrame('abcd', 0.5, 1)
    expect(half.slice(0, 2)).toBe('ab')
    expect(half.slice(2)).not.toBe('cd')
    expect(decodeFrame('a b', 0, 2)[1]).toBe(' ')
  })

  it('names decoding text by its final value and settles on it', () => {
    const view = render(<DecodeText text="Fix login" />)
    const root = view.container.querySelector('[data-decode-text]')!
    expect(root.getAttribute('aria-label')).toBe('Fix login')
    expect(root.textContent).toBe('Fix login')
    view.rerender(<DecodeText text="Fix login flow" />)
    expect(root.getAttribute('aria-label')).toBe('Fix login flow')
    for (let tick = 1; tick <= 5; tick++) flushFrame(tick * 100)
    expect(root.textContent).toBe('Fix login flow')
  })

  it('AC-5 draws skeleton dither and cursors without gradients, blur or glow', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../src/PixelMotion.module.css'), 'utf8')
    expect(css).not.toMatch(/gradient\(|blur\(|box-shadow|backdrop-filter/)
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[^@]*animation: none/su)
  })
})
