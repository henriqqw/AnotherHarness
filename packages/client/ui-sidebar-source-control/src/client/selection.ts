/**
 * The pure half of a comparison's block and line actions (specs/workspace/0007
 * AC-3 to AC-5): which actions a comparison offers, how a picked line is
 * found from its side and number, and the request a pick becomes.
 */
import type {
  ScmDiffHunk, ScmDiffSide, ScmFileDiff, ScmHunkSelection, ScmSelectionAction, ScmSelectionRequest,
} from '@squidharness/squid-api-source-control/types'

/** A text comparison, the only kind with lines to pick. */
export type ScmTextDiff = Extract<ScmFileDiff, { kind: 'text' }>

/** The picked line indexes of each hunk, by hunk index. */
export type LinePicks = ReadonlyMap<number, ReadonlySet<number>>

/**
 * The actions a comparison offers, as VS Code offers them: stage and discard
 * in Changes, unstage in Staged Changes, none for an untracked file, a renamed
 * entry in Changes, or a side the action would have to create.
 * @param side - the comparison's group side.
 * @param diff - the comparison.
 * @param renamed - whether the row carries a rename source.
 * @returns the actions, in button order.
 */
export function selectionActions(side: ScmDiffSide, diff: ScmTextDiff, renamed: boolean): ScmSelectionAction[] {
  if (diff.hunks.length === 0) return []
  if (side === 'index') return diff.after ? ['unstage'] : []
  if (side !== 'working-tree' || renamed || !diff.before) return []
  return diff.after ? ['stage', 'discard'] : ['stage']
}

/**
 * Index every changed line of a hunk by its side and its number on that side.
 * @param hunk - a comparison hunk.
 * @returns `old:<n>` for a removed line and `new:<n>` for an added one, mapped to the line's index in the hunk.
 */
export function changedLines(hunk: ScmDiffHunk): ReadonlyMap<string, number> {
  const lines = new Map<string, number>()
  let oldNo = hunk.oldStart
  let newNo = hunk.newStart
  hunk.lines.forEach((line, index) => {
    if (line.startsWith('+')) lines.set(`new:${newNo++}`, index)
    else if (line.startsWith('-')) lines.set(`old:${oldNo++}`, index)
    else {
      oldNo += 1
      newNo += 1
    }
  })
  return lines
}

/**
 * The changed lines from one index to another, both included, in either order.
 * @param hunk - a comparison hunk.
 * @param from - one end's index.
 * @param to - the other end's index.
 * @returns the indexes of the `+` and `-` lines between them.
 */
export function changedBetween(hunk: ScmDiffHunk, from: number, to: number): number[] {
  const indexes: number[] = []
  for (let at = Math.min(from, to); at <= Math.max(from, to); at += 1) {
    const line = hunk.lines[at]
    if (line !== undefined && (line.startsWith('+') || line.startsWith('-'))) indexes.push(at)
  }
  return indexes
}

/**
 * The request for one action on a comparison: a whole hunk, or the picked lines.
 * @param request - the comparison's path and rename source.
 * @param request.path - the repository-relative path.
 * @param request.origPath - the rename source, when the row has one.
 * @param diff - the comparison as shown.
 * @param action - what to do.
 * @param target - a hunk index for a block action, or the picked lines.
 * @returns the request, with each hunk as shown so the Host can tell if it changed.
 */
export function selectionRequest(
  { path, origPath }: { readonly path: string; readonly origPath?: string | undefined },
  diff: ScmTextDiff, action: ScmSelectionAction, target: number | LinePicks,
): ScmSelectionRequest {
  const selection: ScmHunkSelection[] = []
  const add = (hunk: number, lines?: readonly number[]): void => {
    const shown = diff.hunks[hunk]
    if (shown !== undefined) selection.push({ hunk, shown, ...lines === undefined ? {} : { lines } })
  }
  if (typeof target === 'number') add(target)
  else for (const [hunk, lines] of [...target].sort(([a], [b]) => a - b)) add(hunk, [...lines].sort((a, b) => a - b))
  return { path, ...origPath === undefined ? {} : { origPath }, action, selection }
}

/**
 * How many lines are picked.
 * @param picks - the picks.
 * @returns the total.
 */
export function pickCount(picks: LinePicks): number {
  let count = 0
  for (const lines of picks.values()) count += lines.size
  return count
}
