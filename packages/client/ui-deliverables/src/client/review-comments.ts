/**
 * Line comments on a review diff (spec session/0003): browser-local drafts
 * per Session that survive a reload, the one user message that carries them
 * to the agent, and the delivery mode that message takes.
 *
 * Pending comments never reach a model on their own. Sending composes them
 * into one plain-text user message and submits it through the ordinary
 * prompt path, so the logged `user/message` is exactly what the model sees.
 */
import { createSnapshotStore, type SnapshotStore } from '@squidharness/squid-client-store'
import type { SessionId } from '@squidharness/squid-session/types'
import type { WorkspaceDiffHunk } from '@squidharness/squid-workspace-changes/types'
import { composeReviewMessage, reviewDeliveryMode, type ReviewComment, type ReviewCommentSide } from '../review-message.ts'

export { composeReviewMessage, reviewDeliveryMode } from '../review-message.ts'
export type { ReviewComment, ReviewCommentAnchor, ReviewCommentSide } from '../review-message.ts'

/** Browser storage key of every Session's pending review comments. */
export const REVIEW_COMMENTS_STORAGE_KEY = 'squid.review.comments.v1'

/** Pending comments by Session; a Session without comments has no key. */
export type ReviewCommentsState = Readonly<Record<SessionId, readonly ReviewComment[]>>

/** The two browser-storage calls the controller uses. */
export interface ReviewCommentStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** The Session face sending needs: whether a turn runs, and the ordinary prompt call. */
export interface ReviewCommentTarget {
  /** @returns whether the Session is running a turn now. */
  running(): boolean
  /**
   * Submit one user message.
   * @param text - the composed message.
   * @param mode - `steer` into a running turn, otherwise `queue` a new one.
   * @returns whether the Host admitted the message.
   */
  prompt(text: string, mode: 'queue' | 'steer'): Promise<boolean>
}

/**
 * A short, stable fingerprint of one comparison's hunks: a comment taken on
 * another fingerprint is stale for the comparison now shown.
 * @param hunks - the served hunks.
 * @returns eight lowercase hexadecimal digits.
 */
export function diffRevision(hunks: readonly WorkspaceDiffHunk[]): string {
  // FNV-1a over a canonical rendering; collisions only hide a staleness warning.
  let hash = 0x811c9dc5
  const text = hunks.map(hunk => `${hunk.oldStart},${hunk.oldLines},${hunk.newStart},${hunk.newLines}\n${hunk.lines.join('\n')}`).join('\n@@\n')
  for (let at = 0; at < text.length; at += 1) {
    hash ^= text.charCodeAt(at)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/**
 * The text of each numbered line on one side of a comparison.
 * @param hunks - the served hunks.
 * @param side - which side to number.
 * @returns line text by line number.
 */
export function sideLines(hunks: readonly WorkspaceDiffHunk[], side: ReviewCommentSide): ReadonlyMap<number, string> {
  const lines = new Map<number, string>()
  for (const hunk of hunks) {
    let no = side === 'old' ? hunk.oldStart : hunk.newStart
    for (const line of hunk.lines) {
      const sign = line[0]
      if (side === 'old' ? sign === '+' : sign === '-') continue
      lines.set(no, line.slice(1))
      no += 1
    }
  }
  return lines
}

/**
 * The text of an inclusive line range on one side; lines outside every hunk are skipped.
 * @param lines - line text by number, from {@link sideLines}.
 * @param start - first line.
 * @param end - last line, inclusive.
 * @returns the lines in order.
 */
export function quoteRange(lines: ReadonlyMap<number, string>, start: number, end: number): string[] {
  const quote: string[] = []
  for (let no = start; no <= end; no += 1) {
    const text = lines.get(no)
    if (text !== undefined) quote.push(text)
  }
  return quote
}

function isComment(value: unknown): value is ReviewComment {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v['id'] === 'string' && typeof v['path'] === 'string'
    && (v['side'] === 'old' || v['side'] === 'new')
    && Number.isSafeInteger(v['start']) && Number.isSafeInteger(v['end']) && (v['start'] as number) <= (v['end'] as number)
    && Number.isSafeInteger(v['seq']) && typeof v['revision'] === 'string'
    && typeof v['text'] === 'string' && (v['text']).trim() !== ''
    && Array.isArray(v['quote']) && v['quote'].every(line => typeof line === 'string')
}

/**
 * Parse stored comments, dropping malformed Sessions and entries.
 * @param raw - the stored JSON, or null when nothing is stored.
 * @returns the valid comments by Session.
 */
export function parseStoredComments(raw: string | null): ReviewCommentsState {
  if (raw === null) return {}
  let stored: unknown
  try {
    stored = JSON.parse(raw)
  } catch (_error: unknown) {
    // Malformed storage holds no usable comments.
    return {}
  }
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {}
  const state: Record<SessionId, ReviewComment[]> = {}
  for (const [sessionId, comments] of Object.entries(stored)) {
    if (!Array.isArray(comments)) continue
    const valid = comments.filter(isComment)
    if (valid.length > 0) state[sessionId as SessionId] = valid
  }
  return state
}

/** Every Session's pending review comments, mirrored to browser storage on each change. */
export class ReviewCommentsController {
  /** Pending comments by Session, bound by the review tab as `useReviewComments`. */
  readonly state: SnapshotStore<ReviewCommentsState>
  private readonly sending = new Set<SessionId>()
  private serial = 0

  /**
   * @param storage - browser storage, or undefined where none exists; comments then last for the page.
   * @param now - clock for comment identities.
   */
  constructor(
    private readonly storage: ReviewCommentStorage | undefined,
    private readonly now: () => number = Date.now,
  ) {
    let initial: ReviewCommentsState = {}
    try {
      initial = parseStoredComments(storage?.getItem(REVIEW_COMMENTS_STORAGE_KEY) ?? null)
    } catch (_error: unknown) {
      // Blocked storage leaves the comments page-local.
    }
    this.state = createSnapshotStore<ReviewCommentsState>(initial)
  }

  /**
   * Keep one comment as pending.
   * @param sessionId - the reviewed Session.
   * @param comment - anchor, announcement sequence, and text; blank text is ignored.
   * @returns the stored comment, or undefined for blank text.
   */
  add(sessionId: SessionId, comment: Omit<ReviewComment, 'id'>): ReviewComment | undefined {
    const text = comment.text.trim()
    if (text === '') return undefined
    this.serial += 1
    const stored: ReviewComment = { ...comment, text, id: `${this.now().toString(36)}-${this.serial.toString(36)}` }
    this.write(sessionId, [...this.of(sessionId), stored])
    return stored
  }

  /**
   * Drop one pending comment.
   * @param sessionId - the reviewed Session.
   * @param id - the comment.
   */
  remove(sessionId: SessionId, id: string): void {
    this.write(sessionId, this.of(sessionId).filter(comment => comment.id !== id))
  }

  /**
   * Send the pending comments of one review as one user message, steering a
   * running turn. Sent comments clear once the Host admits the message;
   * comments added meanwhile stay pending, and a refused message keeps all.
   * @param sessionId - the reviewed Session.
   * @param seq - the review announcement's event sequence; comments of other reviews stay pending.
   * @param target - the Session's running state and prompt call.
   * @param stale - whether a comment's anchor no longer matches its comparison.
   * @returns whether a message was admitted; false with nothing pending or a send in flight.
   */
  async send(
    sessionId: SessionId, seq: number, target: ReviewCommentTarget, stale?: (comment: ReviewComment) => boolean,
  ): Promise<boolean> {
    const comments = this.of(sessionId).filter(comment => comment.seq === seq)
    if (comments.length === 0 || this.sending.has(sessionId)) return false
    this.sending.add(sessionId)
    try {
      const admitted = await target.prompt(composeReviewMessage(comments, stale), reviewDeliveryMode(target.running()))
      if (!admitted) return false
      const sent = new Set(comments.map(comment => comment.id))
      this.write(sessionId, this.of(sessionId).filter(comment => !sent.has(comment.id)))
      return true
    } finally {
      this.sending.delete(sessionId)
    }
  }

  private of(sessionId: SessionId): readonly ReviewComment[] {
    return this.state.getSnapshot()[sessionId] ?? []
  }

  private write(sessionId: SessionId, comments: readonly ReviewComment[]): void {
    const others = Object.entries(this.state.getSnapshot()).filter(([id]) => id !== sessionId)
    const next = Object.fromEntries(comments.length === 0 ? others : [...others, [sessionId, comments]]) as ReviewCommentsState
    this.state.set(next)
    try {
      this.storage?.setItem(REVIEW_COMMENTS_STORAGE_KEY, JSON.stringify(next))
    } catch (_error: unknown) {
      // A full or blocked storage keeps the comments for this page only.
    }
  }
}
