/**
 * Conflict markers in a working file (specs/workspace/0007 AC-6): the regions
 * Git writes after a merge, rebase or pull stops, and the text a choice leaves.
 * A region is `<<<<<<< current`, the current lines, an optional diff3
 * `||||||| base` section, `=======`, the incoming lines and `>>>>>>> incoming`.
 * Every line keeps its own carriage return, so a CRLF file stays CRLF.
 */
import { checkedPaths } from './operations.ts'
import type { ScmConflictChoice, ScmConflictRegion, ScmResolveTarget } from './types.ts'

/** A conflict choice that names no region of the file as it is now. */
export class ConflictChangedError extends Error {
  override readonly name = 'ConflictChangedError'
}

/** Marker line positions of one region, as 0-based indexes into the file's lines. */
interface RegionLines {
  readonly start: number
  readonly base: number | undefined
  readonly separator: number
  readonly end: number
  readonly currentLabel: string
  readonly incomingLabel: string
}

/**
 * A line without its carriage return.
 * @param line - a line split on `\n`.
 * @returns the line's text.
 */
function bare(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line
}

/**
 * Find the regions in a file's lines. A `<<<<<<<` inside an open region starts
 * the region again, and a region the file does not close is not a region.
 * @param lines - the file split on `\n`.
 * @returns the regions in file order.
 */
function regionLines(lines: readonly string[]): RegionLines[] {
  const regions: RegionLines[] = []
  let open: { start: number; label: string; base?: number; separator?: number } | undefined
  lines.forEach((raw, at) => {
    const line = bare(raw)
    const opening = /^<{7}(?: (.*))?$/.exec(line)
    if (opening !== null) {
      open = { start: at, label: opening[1] ?? '' }
      return
    }
    if (open === undefined) return
    if (open.separator === undefined) {
      if (open.base === undefined && /^\|{7}(?: .*)?$/.test(line)) open.base = at
      else if (line === '=======') open.separator = at
      return
    }
    const closing = /^>{7}(?: (.*))?$/.exec(line)
    if (closing === null) return
    regions.push({
      start: open.start, base: open.base, separator: open.separator, end: at, currentLabel: open.label, incomingLabel: closing[1] ?? '',
    })
    open = undefined
  })
  return regions
}

/**
 * List a file's conflict regions.
 * @param text - the working file's text.
 * @returns the regions in file order; empty when no complete region remains.
 */
export function parseConflicts(text: string): ScmConflictRegion[] {
  const lines = text.split('\n')
  const slice = (from: number, to: number) => lines.slice(from, to).map(bare)
  return regionLines(lines).map(({ start, base, separator, end, currentLabel, incomingLabel }) => ({
    start: start + 1, end: end + 1, currentLabel, incomingLabel,
    current: slice(start + 1, base ?? separator),
    ...base === undefined ? {} : { base: slice(base + 1, separator) },
    incoming: slice(separator + 1, end),
  }))
}

/**
 * Whether two regions are the same conflict: same lines, markers and sides.
 * @param a - one region.
 * @param b - the other.
 * @returns true when they match in every field.
 */
export function sameConflict(a: ScmConflictRegion, b: ScmConflictRegion): boolean {
  const same = (x: readonly string[] | undefined, y: readonly string[] | undefined) =>
    x === y || (x !== undefined && y !== undefined && x.length === y.length && x.every((line, at) => line === y[at]))
  return a.start === b.start && a.end === b.end && a.currentLabel === b.currentLabel && a.incomingLabel === b.incomingLabel
    && same(a.current, b.current) && same(a.base, b.base) && same(a.incoming, b.incoming)
}

/**
 * Replace one conflict region with the side the user chose. The kept lines
 * keep their own line terminators, and the rest of the file is unchanged.
 * @param text - the working file's text.
 * @param index - the region's index among {@link parseConflicts}' regions.
 * @param choice - the side to keep.
 * @returns the file's new text.
 * @throws ConflictChangedError when the file has no region at that index.
 */
export function resolveConflict(text: string, index: number, choice: ScmConflictChoice): string {
  const lines = text.split('\n')
  const region = regionLines(lines)[index]
  if (region === undefined) throw new ConflictChangedError('the file has no such conflict')
  const current = lines.slice(region.start + 1, region.base ?? region.separator)
  const incoming = lines.slice(region.separator + 1, region.end)
  const kept = choice === 'current' ? current : choice === 'incoming' ? incoming : [...current, ...incoming]
  return [...lines.slice(0, region.start), ...kept, ...lines.slice(region.end + 1)].join('\n')
}

/**
 * The commands that mark conflict paths resolved: one `git add` for kept
 * paths, one `git rm` for removed ones.
 * @param targets - the paths and whether each is removed.
 * @returns the git argument lists, each with every path after `--`.
 */
export function markResolvedPlan(targets: readonly ScmResolveTarget[]): string[][] {
  const keep = targets.filter(target => target.remove !== true).map(target => target.path)
  const remove = targets.filter(target => target.remove === true).map(target => target.path)
  checkedPaths([...keep, ...remove])
  return [
    ...keep.length === 0 ? [] : [['add', '--', ...checkedPaths(keep)]],
    ...remove.length === 0 ? [] : [['rm', '--quiet', '--', ...checkedPaths(remove)]],
  ]
}
