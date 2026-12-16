/**
 * The SQUID pixel logotype: hand-set bitmap letters on an 8-row grid.
 *
 * Letters have 2-cell stems (Q is one cell wider for its tail), and its drop shadow is the
 * same bitmap one cell down and right, painted in a darker shade under the
 * face. "SQ" takes the ink tone and "UID" the signal tone. This module is pure
 * data plus geometry, so the React `PixelLogotype` and the Desktop brand-asset
 * generator draw the exact same cells.
 */

/** Tone of a logotype run. */
export type LogotypeTone = 'ink' | 'accent'

/** Rows of an 8-row letter, all the same length; `#` is a filled cell. */
type Glyph = readonly [string, string, string, string, string, string, string, string]

const GLYPHS: Readonly<Record<'S' | 'Q' | 'U' | 'I' | 'D', Glyph>> = {
  S: [
    '.#####',
    '######',
    '##....',
    '#####.',
    '.#####',
    '....##',
    '######',
    '#####.',
  ],
  Q: [
    '.####..',
    '######.',
    '##..##.',
    '##..##.',
    '##.###.',
    '######.',
    '.#####.',
    '....###',
  ],
  U: [
    '##..##',
    '##..##',
    '##..##',
    '##..##',
    '##..##',
    '##..##',
    '######',
    '.####.',
  ],
  I: [
    '######',
    '######',
    '..##..',
    '..##..',
    '..##..',
    '..##..',
    '######',
    '######',
  ],
  D: [
    '#####.',
    '######',
    '##..##',
    '##..##',
    '##..##',
    '##..##',
    '######',
    '#####.',
  ],
}

/** The logotype: letters in order with the tone each one takes. */
const LETTERS: readonly { glyph: keyof typeof GLYPHS; tone: LogotypeTone }[] = [
  { glyph: 'S', tone: 'ink' },
  { glyph: 'Q', tone: 'ink' },
  { glyph: 'U', tone: 'accent' },
  { glyph: 'I', tone: 'accent' },
  { glyph: 'D', tone: 'accent' },
]

/** Empty cells between letters; the shadow takes one, so one stays clear. */
const LETTER_GAP = 2
/** Shadow offset, in cells, down and to the right. */
const SHADOW_OFFSET = 1

/** Grid height in cells, including the shadow row. */
export const LOGOTYPE_HEIGHT = 8 + SHADOW_OFFSET
/** Grid width in cells, including the shadow column. */
export const LOGOTYPE_WIDTH = LETTERS.reduce((width, { glyph }) => width + GLYPHS[glyph][0].length, 0)
  + (LETTERS.length - 1) * LETTER_GAP + SHADOW_OFFSET

/** Path data for each tone's face and shadow, in grid cells. */
export interface LogotypePaths {
  readonly ink: string
  readonly inkShadow: string
  readonly accent: string
  readonly accentShadow: string
}

/**
 * Build one SVG path that fills the given cells, merging horizontal runs.
 * @param cells - filled cells as `[x, y]` grid coordinates.
 * @returns path data with one rectangle per run.
 */
function runsPath(cells: readonly (readonly [number, number])[]): string {
  const rows = new Map<number, number[]>()
  for (const [x, y] of cells) rows.set(y, [...(rows.get(y) ?? []), x])
  const parts: string[] = []
  for (const [y, xs] of [...rows].sort((a, b) => a[0] - b[0])) {
    const [first, ...rest] = [...new Set(xs)].sort((a, b) => a - b)
    if (first === undefined) continue
    let start = first
    let previous = start
    for (const x of [...rest, Number.NaN]) {
      if (x === previous + 1) {
        previous = x
        continue
      }
      parts.push(`M${String(start)} ${String(y)}h${String(previous - start + 1)}v1h-${String(previous - start + 1)}z`)
      start = x
      previous = x
    }
  }
  return parts.join('')
}

/**
 * Lay out the logotype and return each layer's path data.
 * @returns face and shadow paths per tone on a {@link LOGOTYPE_WIDTH} × {@link LOGOTYPE_HEIGHT} grid.
 */
export function logotypePaths(): LogotypePaths {
  const cells: Record<keyof LogotypePaths, [number, number][]> = { ink: [], inkShadow: [], accent: [], accentShadow: [] }
  let left = 0
  for (const { glyph, tone } of LETTERS) {
    GLYPHS[glyph].forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        if (row[x] !== '#') continue
        cells[tone].push([left + x, y])
        cells[tone === 'ink' ? 'inkShadow' : 'accentShadow'].push([left + x + SHADOW_OFFSET, y + SHADOW_OFFSET])
      }
    })
    left += GLYPHS[glyph][0].length + LETTER_GAP
  }
  return {
    ink: runsPath(cells.ink),
    inkShadow: runsPath(cells.inkShadow),
    accent: runsPath(cells.accent),
    accentShadow: runsPath(cells.accentShadow),
  }
}
