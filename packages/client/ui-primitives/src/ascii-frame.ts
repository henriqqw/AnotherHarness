/**
 * Shared frame clock for pixel ornament (specs/client/0006). One
 * requestAnimationFrame loop drives every subscriber on the page, ticks at a
 * fixed frame rate, stops while the document is hidden or nothing listens, and
 * never starts under reduced motion. Subscribers write frames straight into
 * the DOM, so ornament never re-renders React. Frames go to a `data-frame`
 * attribute that the owner's stylesheet paints with `::before`, so ornament
 * never enters the element's text, selection or copy.
 */
import { useCallback, useRef } from 'react'

/** Frame rate for ornament: low enough to read as pixel animation. */
export const ASCII_FPS = 12

/** Braille spinner frames, one per tick. */
export const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const

type FrameListener = (tick: number) => void

const listeners = new Set<FrameListener>()
let handle: number | undefined
let lastTick = -1
let watchingVisibility = false

/** @returns whether the user asked the platform to reduce motion. */
export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

function hidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

function loop(now: number): void {
  handle = undefined
  if (listeners.size === 0 || hidden()) return
  const tick = Math.floor(now / (1000 / ASCII_FPS))
  if (tick !== lastTick) {
    lastTick = tick
    for (const listener of [...listeners]) listener(tick)
  }
  handle = requestAnimationFrame(loop)
}

function start(): void {
  if (handle !== undefined || listeners.size === 0 || hidden() || typeof requestAnimationFrame !== 'function') return
  handle = requestAnimationFrame(loop)
}

function onVisibility(): void {
  if (hidden()) stop()
  else start()
}

function stop(): void {
  if (handle === undefined) return
  cancelAnimationFrame(handle)
  handle = undefined
}

/**
 * Listen to the shared frame clock.
 * @param listener - called once per tick with a monotonically increasing tick number.
 * @returns unsubscribe; the loop stops when the last listener leaves.
 */
export function subscribeFrames(listener: FrameListener): () => void {
  if (!watchingVisibility && typeof document !== 'undefined') {
    watchingVisibility = true
    document.addEventListener('visibilitychange', onVisibility)
  }
  listeners.add(listener)
  start()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) stop()
  }
}

/** @returns whether the shared loop currently holds an animation frame (test seam). */
export function frameLoopActive(): boolean {
  return handle !== undefined
}

/**
 * Attach a frame-driven writer to an element while it is on screen.
 * @param element - the element the writer paints.
 * @param paint - writes the frame for one tick.
 * @returns detach.
 */
export function attachFrames(element: Element, paint: (tick: number) => void): () => void {
  if (prefersReducedMotion()) return () => {}
  let unsubscribe: (() => void) | undefined
  const follow = (visible: boolean) => {
    if (visible && unsubscribe === undefined) unsubscribe = subscribeFrames(paint)
    else if (!visible && unsubscribe !== undefined) { unsubscribe(); unsubscribe = undefined }
  }
  if (typeof IntersectionObserver !== 'function') {
    follow(true)
    return () => { follow(false) }
  }
  const observer = new IntersectionObserver((entries) => { follow(entries.some(entry => entry.isIntersecting)) })
  observer.observe(element)
  follow(true)
  return () => { observer.disconnect(); follow(false) }
}

/**
 * Cycle frames in an element's `data-frame` attribute without React renders.
 * Paint it with `content: attr(data-frame)` on `::before`.
 * @param frames - frames shown in order; the first is the static frame under reduced motion.
 * @returns a ref callback for the element whose frame cycles.
 */
export function useAsciiFrame(frames: readonly string[]): (element: HTMLElement | null) => void {
  const detach = useRef<(() => void) | undefined>(undefined)
  const framesRef = useRef(frames)
  framesRef.current = frames
  return useCallback((element: HTMLElement | null) => {
    detach.current?.()
    detach.current = undefined
    if (element === null) return
    element.dataset['frame'] = framesRef.current[0] ?? ''
    detach.current = attachFrames(element, (tick) => {
      const current = framesRef.current
      element.dataset['frame'] = current[tick % current.length] ?? ''
    })
  }, [])
}
