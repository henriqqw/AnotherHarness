/** Pixel ornament primitives for the retro identity (specs/client/0006). */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { attachFrames, prefersReducedMotion, SPINNER_FRAMES, useAsciiFrame } from './ascii-frame.ts'
import css from './PixelMotion.module.css'

/**
 * Braille spinner driven by the shared frame clock.
 * @param props.className - placement class.
 * @returns a decorative spinner; pair it with a text status.
 */
export function PixelSpinner({ className }: { className?: string | undefined }) {
  const ref = useAsciiFrame(SPINNER_FRAMES)
  return <span ref={ref} className={clsx(css.spinner, className)} data-pixel-spinner aria-hidden="true" />
}

/**
 * Blinking block cursor that marks live or empty input.
 * @param props.className - placement class.
 * @returns a decorative `█`.
 */
export function BlockCursor({ className }: { className?: string | undefined }) {
  return <span className={clsx(css.cursor, className)} data-block-cursor aria-hidden="true">█</span>
}

/**
 * Render a ratio as block cells, for example `[■■■□□]`.
 * @param ratio - progress from 0 to 1; values outside are clamped.
 * @param cells - number of cells.
 * @returns the filled and empty runs.
 */
export function blockCells(ratio: number, cells = 5): { filled: string; empty: string } {
  const safe = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0
  const count = Math.max(1, Math.floor(cells))
  const filled = safe > 0 ? Math.max(1, Math.round(safe * count)) : 0
  return { filled: '■'.repeat(filled), empty: '□'.repeat(count - filled) }
}

/**
 * Block progress meter: `[■■■□□] 60%`.
 * @param props.ratio - progress from 0 to 1.
 * @param props.label - accessible name of the measured quantity.
 * @param props.cells - number of cells, 5 by default.
 * @param props.caption - optional trailing text such as `8k`.
 * @param props.className - placement class.
 * @returns a progressbar with visible block cells.
 */
export function BlockProgress({ ratio, label, cells = 5, caption, className }: {
  ratio: number
  label: string
  cells?: number | undefined
  caption?: string | undefined
  className?: string | undefined
}) {
  const { filled, empty } = blockCells(ratio, cells)
  const percent = Math.round(Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0)) * 100)
  return (
    <span
      className={clsx(css.progress, className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      data-block-progress
    >
      <span className={css.progressCells} aria-hidden="true">
        [<span className={css.progressFilled}>{filled}</span>{empty}]
      </span>
      {caption !== undefined && <span aria-hidden="true">{caption}</span>}
    </span>
  )
}

/** Skeleton shapes: text lines, a block, a sidebar row or a chat turn. */
export type PixelSkeletonVariant = 'line' | 'block' | 'row' | 'turn'

/**
 * Dither skeleton that holds the content's place while it loads.
 * @param props.variant - shape of each item.
 * @param props.count - number of items, 3 by default.
 * @param props.label - accessible loading status.
 * @param props.className - placement class.
 * @returns a busy status region.
 */
export function PixelSkeleton({ variant = 'line', count = 3, label, className }: {
  variant?: PixelSkeletonVariant | undefined
  count?: number | undefined
  label: string
  className?: string | undefined
}) {
  const items = Array.from({ length: Math.max(1, count) }, (_, index) => index)
  return (
    <div className={clsx(css.skeleton, className)} role="status" aria-busy="true" aria-label={label} data-pixel-skeleton={variant}>
      {items.map(index => <SkeletonItem key={index} variant={variant} />)}
    </div>
  )
}

function SkeletonItem({ variant }: { variant: PixelSkeletonVariant }) {
  if (variant === 'row') {
    return (
      <span className={css.row} aria-hidden="true">
        <span className={clsx(css.dither, css.rowGlyph)} />
        <span className={clsx(css.dither, css.rowText)} />
      </span>
    )
  }
  if (variant === 'turn') {
    return (
      <span className={css.turn} aria-hidden="true">
        <span className={clsx(css.dither, css.turnPrompt)} />
        <span className={clsx(css.dither, css.line)} />
        <span className={clsx(css.dither, css.line)} />
        <span className={clsx(css.dither, css.line)} />
      </span>
    )
  }
  return <span className={clsx(css.dither, variant === 'block' ? css.block : css.line)} aria-hidden="true" />
}

/** Characters a decoding title passes through. */
export const DECODE_GLYPHS = '#%&@$*+=?/<>░▒▓'

/** Number of frames a decode lasts (about 240ms at 12fps). */
export const DECODE_FRAMES = 3

/**
 * Scramble the not-yet-resolved tail of a text for one decode frame.
 * @param text - final text.
 * @param progress - resolved share from 0 to 1.
 * @param seed - frame number, so each frame differs deterministically.
 * @returns the partially decoded text with spaces kept.
 */
export function decodeFrame(text: string, progress: number, seed: number): string {
  const chars = Array.from(text)
  const resolved = Math.floor(chars.length * Math.min(1, Math.max(0, progress)))
  return chars.map((char, index) => {
    if (index < resolved || char.trim() === '') return char
    return DECODE_GLYPHS[(index * 7 + seed * 13) % DECODE_GLYPHS.length] ?? char
  }).join('')
}

/**
 * Text that resolves from scrambled glyphs when it changes. Use only for
 * generated titles and headings, never for answers.
 * @param props.text - final text, always the accessible name.
 * @param props.className - placement class.
 * @returns the decoding text.
 */
export function DecodeText({ text, className }: { text: string; className?: string | undefined }) {
  const ref = useRef<HTMLSpanElement>(null)
  const previous = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    const first = previous.current === undefined
    previous.current = text
    element.textContent = text
    if (first || prefersReducedMotion() || text === '') return
    let start: number | undefined
    const detach = attachFrames(element, (tick) => {
      start ??= tick
      const frame = tick - start
      if (frame >= DECODE_FRAMES) {
        element.textContent = text
        detach()
        return
      }
      element.textContent = decodeFrame(text, frame / DECODE_FRAMES, tick)
    })
    return () => { detach(); element.textContent = text }
  }, [text])
  return (
    <span className={clsx(css.decode, className)} aria-label={text} data-decode-text>
      <span ref={ref} aria-hidden="true" />
    </span>
  )
}

/**
 * Show a loading state only for loads long enough to notice: after `delay`
 * milliseconds, then for at least `minimum` milliseconds so it never flickers.
 * @param loading - whether the content is still loading.
 * @param options.delay - wait before showing, 150ms by default.
 * @param options.minimum - shortest visible time, 300ms by default.
 * @returns whether to show the loading state.
 */
export function useDeferredLoading(loading: boolean, { delay = 150, minimum = 300 }: { delay?: number; minimum?: number } = {}): boolean {
  const [visible, setVisible] = useState(false)
  const shownAt = useRef<number | undefined>(undefined)
  const show = useCallback(() => { shownAt.current = Date.now(); setVisible(true) }, [])
  useEffect(() => {
    if (loading) {
      if (shownAt.current !== undefined) return
      const timer = setTimeout(show, delay)
      return () => { clearTimeout(timer) }
    }
    if (shownAt.current === undefined) return
    const remaining = shownAt.current + minimum - Date.now()
    const hide = () => { shownAt.current = undefined; setVisible(false) }
    if (remaining <= 0) { hide(); return }
    const timer = setTimeout(hide, remaining)
    return () => { clearTimeout(timer) }
  }, [loading, delay, minimum, show])
  return visible
}
