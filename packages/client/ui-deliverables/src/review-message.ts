/**
 * The text of a review message (spec session/0003): pending line comments
 * composed into the one plain-text user message the agent receives, and the
 * delivery mode it takes. Shared by the browser and the Host-side tests that
 * check the logged message is the model input.
 */

/** The comparison side a comment is anchored to: the turn-start text or the turn-end text. */
export type ReviewCommentSide = 'old' | 'new'

/** Where a comment points: one file, one side, and an inclusive line range on that side. */
export interface ReviewCommentAnchor {
  /** Workspace-relative or absolute path the comparison names. */
  readonly path: string
  readonly side: ReviewCommentSide
  /** First commented line, 1-based on the anchor's side. */
  readonly start: number
  /** Last commented line, inclusive; equal to `start` for one line. */
  readonly end: number
  /** The comparison revision the anchor was taken on; see {@link diffRevision}. */
  readonly revision: string
  /** The commented lines' text when the anchor was taken, kept for stale anchors. */
  readonly quote: readonly string[]
}

/** One pending comment. */
export interface ReviewComment extends ReviewCommentAnchor {
  /** Browser-minted identity, unique within its Session. */
  readonly id: string
  /** The review announcement's event sequence the comment was written in. */
  readonly seq: number
  /** The user's comment text, trimmed and non-empty. */
  readonly text: string
}

function lineAnchor(comment: ReviewCommentAnchor): string {
  return comment.start === comment.end ? `L${comment.start}` : `L${comment.start}-L${comment.end}`
}

/**
 * Compose pending comments into the one user message the agent receives.
 * Each comment names its file, its side (`before` is the turn-start text,
 * `after` the turn-end text) and its lines, quotes the commented code, and
 * says so when the comparison changed after the comment was written.
 * @param comments - the comments in the order they were written.
 * @param stale - whether a comment's anchor no longer matches the current comparison.
 * @returns the message text.
 */
export function composeReviewMessage(
  comments: readonly ReviewComment[],
  stale: (comment: ReviewComment) => boolean = () => false,
): string {
  const header = comments.length === 1 ? 'Review comment on your changes:' : `Review comments on your changes (${comments.length}):`
  const blocks = comments.map((comment, at) => {
    const side = comment.side === 'old' ? 'before' : 'after'
    const lines = [`${at + 1}. ${comment.path}:${lineAnchor(comment)} (${side})${stale(comment) ? ' [the diff changed since this comment]' : ''}`]
    for (const quoted of comment.quote) lines.push(`   > ${quoted}`)
    for (const text of comment.text.split('\n')) lines.push(`   ${text}`)
    return lines.join('\n')
  })
  return [header, ...blocks].join('\n\n')
}

/**
 * The delivery mode of a review message: feedback steers a running turn
 * instead of waiting for it to end; an idle Session starts a new turn.
 * @param running - whether the Session is running a turn.
 * @returns the prompt mode.
 */
export function reviewDeliveryMode(running: boolean): 'queue' | 'steer' {
  return running ? 'steer' : 'queue'
}
