import clsx from 'clsx'
import css from './StateDot.module.css'
import { IconCheckOutlineRegular } from './icons/index.tsx'
import { SPINNER_FRAMES, useAsciiFrame } from './ascii-frame.ts'

/**
 * State semantic: green done / amber user-attention / braille loading spinner /
 * red error / neutral-grey idle for a tracked subject with nothing in progress.
 */
export type StateDotState = 'done' | 'warning' | 'ongoing' | 'error' | 'idle'

/**
 * Terminal status glyph of each solid state (specs/client/0005 AC-13): `•`
 * done, `!` waits for the user, `×` failed, `◷` idle or queued. The ongoing
 * state is the braille spinner instead.
 */
export const STATE_GLYPHS = { done: '•', warning: '!', error: '×', idle: '◷' } as const satisfies Record<Exclude<StateDotState, 'ongoing'>, string>

/**
 * Render a state glyph; the glyph is painted from `data-glyph`, so it never enters text or copy.
 * @param props.state - which of `done`, `warning`, `ongoing`, `error`, or `idle` to show.
 * @param props.size - outer diameter in px; defaults to 14 for ongoing and 10 for solid states.
 * @param props.className - extra class for layout placement.
 * @param props.appearance - compact dot by default; step uses a filled check or hollow pending circle.
 * @returns the dot element (aria-hidden; pair with text for accessibility).
 */
export function StateDot({ state, size, className, appearance = 'dot' }: {
  state: StateDotState
  size?: number | undefined
  className?: string | undefined
  appearance?: 'dot' | 'step'
}) {
  const edge = size ?? (state === 'ongoing' ? 14 : 10)
  if (state === 'ongoing') return <OngoingSpinner edge={edge} className={className} />
  return (
    <span
      className={clsx(appearance === 'step' ? css.step : css.dot, className)}
      data-state={state}
      data-glyph={appearance === 'step' ? undefined : STATE_GLYPHS[state]}
      style={{ width: edge, height: edge }}
      aria-hidden="true"
    >{appearance === 'step' && state === 'done' && <IconCheckOutlineRegular size={edge - 2} />}</span>
  )
}

/**
 * Braille loader on the shared frame clock. Every spinner reads the same
 * absolute tick, so loaders started at different moments stay in phase.
 * @param props.edge - glyph cell size in px.
 * @param props.className - placement class.
 * @returns the decorative spinner.
 */
function OngoingSpinner({ edge, className }: { edge: number; className?: string | undefined }) {
  const ref = useAsciiFrame(SPINNER_FRAMES)
  return (
    <span
      ref={ref}
      className={clsx(css.spinner, className)}
      data-state="ongoing"
      style={{ width: edge, height: edge, fontSize: edge }}
      aria-hidden="true"
    />
  )
}
