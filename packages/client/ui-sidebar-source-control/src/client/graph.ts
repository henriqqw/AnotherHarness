/**
 * The Graph's lane layout, computed from parent hashes so the wire carries no
 * geometry (specs/workspace/0007). Each row knows the lanes that enter it from
 * above, the lane its commit sits in, and the lanes that leave it below; the
 * view draws a line per lane and a dot per commit from that alone.
 */
import type { ScmCommit } from '@squidharness/squid-api-source-control/types'

/** One drawn row of the Graph. */
export interface GraphRow {
  readonly commit: ScmCommit
  /** The lane the commit's dot sits in. */
  readonly lane: number
  /** Lanes entering the row from above; each holds the hash it is waiting for, or null when free. */
  readonly above: readonly (string | null)[]
  /** Lanes leaving the row below. */
  readonly below: readonly (string | null)[]
  /** Lanes above that end at this commit: its children's lines converge on the dot. */
  readonly into: readonly number[]
  /** Lanes below that start at this commit: one per parent. */
  readonly out: readonly number[]
}

/**
 * Place each commit in a lane, in the order given (children before parents, as `--topo-order` lists them).
 * @param commits - the listed commits.
 * @returns one row per commit.
 */
export function graphRows(commits: readonly ScmCommit[]): GraphRow[] {
  const rows: GraphRow[] = []
  let lanes: (string | null)[] = []
  for (const commit of commits) {
    const above = lanes
    const into = above.flatMap((hash, index) => hash === commit.hash ? [index] : [])
    // A commit no listed child waits for (a branch tip) takes the first free lane.
    const free = above.indexOf(null)
    const lane = into[0] ?? (free === -1 ? above.length : free)
    const below = [...above]
    while (below.length <= lane) below.push(null)
    for (const index of into) below[index] = null
    const out: number[] = []
    commit.parents.forEach((parent, order) => {
      const waiting = below.indexOf(parent)
      if (waiting !== -1) {
        // Another child already waits for this parent: the line joins that lane.
        out.push(waiting)
        return
      }
      if (order === 0) {
        below[lane] = parent
        out.push(lane)
        return
      }
      const slot = below.indexOf(null)
      const index = slot === -1 ? below.length : slot
      below[index] = parent
      out.push(index)
    })
    while (below.length > 0 && below.at(-1) === null) below.pop()
    rows.push({ commit, lane, above, below, into, out })
    lanes = below
  }
  return rows
}

/**
 * The widest row's lane count, for the column width.
 * @param rows - the laid-out rows.
 * @returns at least one lane.
 */
export function laneCount(rows: readonly GraphRow[]): number {
  let widest = 1
  for (const row of rows) widest = Math.max(widest, row.lane + 1, row.above.length, row.below.length)
  return widest
}
