import clsx from 'clsx'
import { BRAND_MARK_HEIGHT, BRAND_MARK_IMAGE, BRAND_MARK_WIDTH } from './brand-artwork.ts'
import css from './BrandWordmark.module.css'
import type { IconProps } from './icons/props.ts'
import { LOGOTYPE_HEIGHT, LOGOTYPE_WIDTH, logotypePaths } from './pixel-logotype.ts'

/** Display options for the SQUID wordmark. */
export interface BrandWordmarkProps extends IconProps {
  /** Whether to include the leading squid mark; defaults to true. */
  includeMark?: boolean | undefined
}

/** Space between the mark and the logotype, in logotype cells. */
const MARK_GAP = 3
/** Mark width when it is as tall as the logotype grid, in logotype cells. */
const MARK_WIDTH = (LOGOTYPE_HEIGHT * BRAND_MARK_WIDTH) / BRAND_MARK_HEIGHT
const PATHS = logotypePaths()

/**
 * Render the SQUID pixel logotype: bitmap letters with a hard drop shadow,
 * "SQ" in ink and "UID" in the signal tone, each tone colored by the theme.
 * @param props.size - height in px (default 24; width follows the logotype grid).
 * @param props.className - extra class for layout placement.
 * @param props.includeMark - whether to include the leading squid mark.
 * @returns the wordmark svg (aria-hidden decorative brand art).
 */
export function BrandWordmark({ size = 24, className, includeMark = true }: BrandWordmarkProps) {
  const offset = includeMark ? MARK_WIDTH + MARK_GAP : 0
  const width = offset + LOGOTYPE_WIDTH
  return (
    <svg
      width={(size * width) / LOGOTYPE_HEIGHT}
      height={size}
      className={clsx(css.logotype, className)}
      viewBox={`0 0 ${width.toFixed(2)} ${String(LOGOTYPE_HEIGHT)}`}
      fill="none"
      aria-hidden="true"
    >
      {includeMark && <image href={BRAND_MARK_IMAGE} width={MARK_WIDTH} height={LOGOTYPE_HEIGHT} />}
      <g transform={`translate(${offset.toFixed(2)} 0)`} shapeRendering="crispEdges">
        <path className={css.inkShadow} d={PATHS.inkShadow} />
        <path className={css.accentShadow} d={PATHS.accentShadow} />
        <path className={css.ink} d={PATHS.ink} />
        <path className={css.accent} d={PATHS.accent} />
      </g>
    </svg>
  )
}
