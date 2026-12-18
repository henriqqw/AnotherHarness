/** Shared file comparison for the turn-tail hover preview and Sidebar review. */
import { Fragment, useMemo, useRef } from 'react'
import type { KeyboardEvent, ReactNode, UIEvent } from 'react'
import { Button, languageForPath, useCodeHighlighter } from '@squidharness/squid-client-ui-primitives'
import type { CodeHighlighter, HighlightSpan } from '@squidharness/squid-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { WorkspaceDiffHunk } from '@squidharness/squid-workspace-changes/types'
import type { ChangesDiff } from '../changes.ts'
import type { ChangesDiffState } from './changes-diff.ts'
import type { NS } from './locales.ts'
import type { ReviewComment, ReviewCommentSide } from './review-comments.ts'
import css from './FileDiff.module.css'

/** A comment being written: its side, its inclusive line range, and its text so far. */
export interface DiffCommentDraft {
  readonly side: ReviewCommentSide
  readonly start: number
  readonly end: number
  readonly text: string
}

/**
 * The review tab's comment layer over one comparison (spec session/0003).
 * Previews omit it and draw no comment controls.
 */
export interface DiffCommentLayer {
  /** The shown comparison's revision; a comment taken on another one is stale. */
  readonly revision: string
  /** Pending comments on the shown file. */
  readonly comments: readonly ReviewComment[]
  /** The comment being written, if any. */
  readonly draft: DiffCommentDraft | undefined
  /**
   * A line's comment control was pressed.
   * @param side - the side the line belongs to.
   * @param no - the line number on that side.
   * @param extend - Shift was held: extend the open draft on the same side to this line.
   */
  readonly onLine: (side: ReviewCommentSide, no: number, extend: boolean) => void
  /** @param text - the draft's new text. */
  readonly onDraftText: (text: string) => void
  /** Keep the draft as a pending comment. */
  readonly onDraftSave: () => void
  /** Drop the draft. */
  readonly onDraftCancel: () => void
  /** Keep the draft, then send every pending comment (Mod+Enter). */
  readonly onSendAll: () => void
  /** @param id - the pending comment to drop. */
  readonly onRemove: (id: string) => void
}

/**
 * Block and line actions over one comparison (Source Control, specs/workspace/0007).
 * Each hunk header carries the caller's actions, and each added or removed line
 * a control that picks it. Lines are named by hunk, side and line number,
 * which identify one changed line of a hunk.
 */
export interface DiffSelectionLayer {
  /**
   * The controls drawn in a hunk's header.
   * @param hunk - the hunk's index in the comparison.
   * @returns the controls, or nothing.
   */
  readonly hunkActions: (hunk: number) => ReactNode
  /**
   * Whether a changed line is picked.
   * @param hunk - the hunk's index.
   * @param side - `old` for a removed line, `new` for an added one.
   * @param no - the line's number on that side.
   * @returns true when picked.
   */
  readonly picked: (hunk: number, side: ReviewCommentSide, no: number) => boolean
  /**
   * A changed line's control was pressed.
   * @param hunk - the hunk's index.
   * @param side - `old` for a removed line, `new` for an added one.
   * @param no - the line's number on that side.
   * @param extend - Shift was held: pick every changed line from the last one pressed in the hunk to this one.
   */
  readonly onPick: (hunk: number, side: ReviewCommentSide, no: number, extend: boolean) => void
  /**
   * The accessible name of a changed line's control.
   * @param side - `old` for a removed line, `new` for an added one.
   * @param no - the line's number on that side.
   * @returns the name.
   */
  readonly pickLabel: (side: ReviewCommentSide, no: number) => string
}

/** Whether a key event is Mod+Enter: Control on Windows and Linux, Command on macOS. */
export function isModEnter(event: KeyboardEvent): boolean {
  return event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing
}

/** The anchor of a line range, as the cards and the sent message spell it. */
function rangeAnchor(start: number, end: number, t: PropsLocale<typeof NS>['t']): string {
  return start === end
    ? t('review.comment.line', { line: String(start) })
    : t('review.comment.range', { start: String(start), end: String(end) })
}

/** One pending comment under its last line. */
function CommentCard({ comment, layer, t }: { comment: ReviewComment; layer: DiffCommentLayer } & PropsLocale<typeof NS>): ReactNode {
  const stale = comment.revision !== layer.revision
  return (
    <div className={css.comment} data-review-comment={comment.id} data-review-comment-stale={stale || undefined}>
      <div className={css.commentHead}>
        <span className={css.commentGlyph} aria-hidden>{'›'}</span>
        <span className={css.commentAnchor}>
          {t(comment.side === 'old' ? 'review.comment.before' : 'review.comment.after', { lines: rangeAnchor(comment.start, comment.end, t) })}
        </span>
        {stale && <span className={css.commentStale} role="note">{t('review.comment.stale')}</span>}
        <button type="button" className={css.commentRemove} aria-label={t('review.comment.remove')}
          onClick={() => { layer.onRemove(comment.id) }}>×</button>
      </div>
      {stale && comment.quote.length > 0 && <pre className={css.commentQuote}>{comment.quote.join('\n')}</pre>}
      <p className={css.commentText}>{comment.text}</p>
    </div>
  )
}

/** The inline box a comment is written in. */
function DraftBox({ draft, layer, t }: { draft: DiffCommentDraft; layer: DiffCommentLayer } & PropsLocale<typeof NS>): ReactNode {
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (isModEnter(event)) {
      event.preventDefault()
      event.stopPropagation()
      layer.onSendAll()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      layer.onDraftCancel()
    }
  }
  return (
    <div className={css.comment} data-review-comment-draft>
      <div className={css.commentHead}>
        <span className={css.commentGlyph} aria-hidden>{'›'}</span>
        <span className={css.commentAnchor}>
          {t(draft.side === 'old' ? 'review.comment.before' : 'review.comment.after', { lines: rangeAnchor(draft.start, draft.end, t) })}
        </span>
      </div>
      <textarea className={css.commentInput} value={draft.text} autoFocus rows={3}
        aria-label={t('review.comment.input')} placeholder={t('review.comment.placeholder')}
        onChange={(event) => { layer.onDraftText(event.target.value) }} onKeyDown={onKeyDown} />
      <div className={css.commentActions}>
        <Button size="sm" variant="ghost" onClick={layer.onDraftCancel}>{t('review.comment.cancel')}</Button>
        <Button size="sm" variant="primary" disabled={draft.text.trim() === ''} onClick={layer.onDraftSave}>{t('review.comment.save')}</Button>
      </div>
    </div>
  )
}

/** The cards ending at one line of one side, and the draft when it ends there. */
function cardsAt(layer: DiffCommentLayer | undefined, side: ReviewCommentSide, no: number | undefined, t: PropsLocale<typeof NS>['t']): ReactNode[] {
  if (layer === undefined || no === undefined) return []
  const cards: ReactNode[] = layer.comments
    .filter(comment => comment.side === side && comment.end === no)
    .map(comment => <CommentCard key={comment.id} comment={comment} layer={layer} t={t} />)
  const draft = layer.draft
  if (draft !== undefined && draft.side === side && draft.end === no) cards.push(<DraftBox key="draft" draft={draft} layer={layer} t={t} />)
  return cards
}

/** Whether a line falls inside the draft's range. */
function inDraft(layer: DiffCommentLayer | undefined, side: ReviewCommentSide, no: number | undefined): boolean {
  const draft = layer?.draft
  return draft !== undefined && no !== undefined && draft.side === side && no >= draft.start && no <= draft.end
}

/** The `+` control that opens a comment on one line; its glyph is drawn by CSS so line text stays the line's own. */
function AddComment({ layer, side, no, t }: {
  layer: DiffCommentLayer | undefined
  side: ReviewCommentSide
  no: number | undefined
} & PropsLocale<typeof NS>): ReactNode {
  if (layer === undefined || no === undefined) return null
  return <button type="button" className={css.addComment} data-review-comment-add={`${side}:${no}`}
    aria-label={t('review.comment.add', { line: String(no) })}
    onClick={(event) => { layer.onLine(side, no, event.shiftKey) }} />
}

/** The control that picks one changed line; drawn over the line-number gutter like the comment control. */
function PickLine({ selection, hunk, side, no, kind }: {
  selection: DiffSelectionLayer | undefined
  hunk: number
  side: ReviewCommentSide
  no: number | undefined
  kind: DiffRow['kind'] | undefined
}): ReactNode {
  if (selection === undefined || no === undefined || kind === undefined || kind === 'context') return null
  const pressed = selection.picked(hunk, side, no)
  return <button type="button" className={css.pickLine} aria-pressed={pressed} data-diff-pick={`${hunk}:${side}:${no}`}
    aria-label={selection.pickLabel(side, no)}
    onClick={(event) => { selection.onPick(hunk, side, no, event.shiftKey) }} />
}

/** Whether a changed line is picked, for its row's mark. */
function isPicked(selection: DiffSelectionLayer | undefined, hunk: number, side: ReviewCommentSide, no: number | undefined): boolean {
  return selection !== undefined && no !== undefined && selection.picked(hunk, side, no)
}

/** A hunk's header line, with the selection layer's actions when there is one. */
function HunkHeader({ text, actions }: { text: string; actions: ReactNode }): ReactNode {
  return <div className={css.hunkHeader} data-diff-hunk-header>
    {text}
    {actions !== undefined && actions !== null && <span className={css.hunkActions}>{actions}</span>}
  </div>
}

/** Maximum rendered lines per comparison. */
export const MAX_RENDERED_LINES = 5000

/** One drawn line of a hunk with its line numbers on each side. */
export interface DiffRow {
  kind: 'add' | 'del' | 'context'
  old: number | undefined
  new: number | undefined
  text: string
}

/** One side-by-side row: the old side, the new side, or both. */
export interface SplitRow {
  left?: { no: number; text: string; kind: 'del' | 'context' }
  right?: { no: number; text: string; kind: 'add' | 'context' }
}

interface HunkHighlights {
  old: ReadonlyMap<number, readonly HighlightSpan[]> | undefined
  new: ReadonlyMap<number, readonly HighlightSpan[]> | undefined
}

function highlightedSide(rows: readonly DiffRow[], side: 'old' | 'new', highlighter: CodeHighlighter): HunkHighlights['old'] {
  const source = rows.flatMap((row) => {
    const no = row[side]
    return no === undefined ? [] : [{ no, text: row.text }]
  })
  if (source.length === 0) return new Map()
  const highlighted = highlighter(source.map(line => line.text).join('\n'))
  if (highlighted === undefined) return undefined
  return new Map(source.map((line, index) => {
    // Shiki omits one terminal empty token row; retain an aligned empty run for that source line.
    return [line.no, highlighted[index] ?? []]
  }))
}

function hunkHighlights(hunk: WorkspaceDiffHunk, highlighter: CodeHighlighter): HunkHighlights {
  const rows = hunkRows(hunk)
  return { old: highlightedSide(rows, 'old', highlighter), new: highlightedSide(rows, 'new', highlighter) }
}

function DiffText({ text, spans }: { text: string; spans: readonly HighlightSpan[] | undefined }): ReactNode {
  return <span className={css.text} data-diff-code={spans === undefined ? undefined : ''}>
    {spans === undefined ? text : spans.map((span, index) => <span key={index} style={span.style}>{span.text}</span>)}
  </span>
}

/**
 * Number a hunk's lines: context lines count on both sides, deletions on the
 * old side, additions on the new side.
 * @param hunk - a served hunk.
 * @returns the rows in order.
 */
export function hunkRows(hunk: WorkspaceDiffHunk): DiffRow[] {
  let oldNo = hunk.oldStart
  let newNo = hunk.newStart
  return hunk.lines.map((line) => {
    const text = line.slice(1)
    switch (line[0]) {
      case '+': return { kind: 'add', old: undefined, new: newNo++, text }
      case '-': return { kind: 'del', old: oldNo++, new: undefined, text }
      default: return { kind: 'context', old: oldNo++, new: newNo++, text }
    }
  })
}

/**
 * Pair a hunk's lines for the side-by-side view: each run of deletions is
 * aligned with the run of additions that follows it, row by row, and context
 * lines sit on both sides.
 * @param hunk - a served hunk.
 * @returns the rows in order.
 */
export function splitRows(hunk: WorkspaceDiffHunk): SplitRow[] {
  const rows: SplitRow[] = []
  let dels: NonNullable<SplitRow['left']>[] = []
  let adds: NonNullable<SplitRow['right']>[] = []
  const flush = (): void => {
    for (let at = 0; at < Math.max(dels.length, adds.length); at += 1) {
      const left = dels[at]
      const right = adds[at]
      rows.push({ ...left === undefined ? {} : { left }, ...right === undefined ? {} : { right } })
    }
    dels = []
    adds = []
  }
  for (const row of hunkRows(hunk)) {
    if (row.kind === 'del') dels.push({ no: row.old as number, text: row.text, kind: 'del' })
    else if (row.kind === 'add') adds.push({ no: row.new as number, text: row.text, kind: 'add' })
    else {
      flush()
      rows.push({ left: { no: row.old as number, text: row.text, kind: 'context' }, right: { no: row.new as number, text: row.text, kind: 'context' } })
    }
  }
  flush()
  return rows
}

/**
 * The hunks to draw, cut at {@link MAX_RENDERED_LINES} lines in total.
 * @param hunks - served hunks.
 * @returns the hunks with the last one shortened as needed, and whether anything was cut.
 */
export function renderedHunks(hunks: readonly WorkspaceDiffHunk[]): { hunks: WorkspaceDiffHunk[]; truncated: boolean } {
  let budget = MAX_RENDERED_LINES
  const kept: WorkspaceDiffHunk[] = []
  for (const hunk of hunks) {
    if (budget === 0) return { hunks: kept, truncated: true }
    kept.push(hunk.lines.length <= budget ? hunk : { ...hunk, lines: hunk.lines.slice(0, budget) })
    budget -= Math.min(budget, hunk.lines.length)
  }
  return { hunks: kept, truncated: hunks.some((hunk, at) => kept[at] !== hunk) }
}

/** The one-line fact about a text comparison worth stating above its hunks, if any. */
function noteOf(diff: Extract<ChangesDiff, { kind: 'text' }>): 'diff.created' | 'diff.deleted' | 'diff.unchanged' | undefined {
  if (!diff.before) return 'diff.created'
  if (!diff.after) return 'diff.deleted'
  if (diff.hunks.length === 0) return 'diff.unchanged'
  return undefined
}

/**
 * Render a file comparison with the same states and highlighting in previews and review tabs.
 * Addition-only and deletion-only comparisons use one column without changing the requested layout.
 * @param props - comparison state, layout choices, retry action, and localized copy.
 * @returns the comparison or its loading, unavailable, or error state.
 */
export function FileDiff({ state, split, wrap, retry, comments, selection, t }: {
  state: ChangesDiffState | undefined
  split: boolean
  wrap: boolean
  retry: () => void
  /** The review tab's comment layer; previews omit it. */
  comments?: DiffCommentLayer | undefined
  /** Source Control's block and line actions; other views omit them. */
  selection?: DiffSelectionLayer | undefined
} & PropsLocale<typeof NS>): ReactNode {
  if (state === undefined || state === 'loading') return <p className={css.status} role="status">{t('diff.loading')}</p>
  if (state === 'missing') return <p className={css.status}>{t('diff.missing')}</p>
  if (state === 'error') {
    return <div className={css.status}><span>{t('diff.error')}</span><Button size="sm" onClick={retry}>{t('presented.retry')}</Button></div>
  }
  if (state.kind === 'binary') return <p className={css.status}>{t('diff.binary')}</p>
  if (state.kind === 'oversized') return <p className={css.status}>{t('diff.oversized')}</p>
  const hasAdditions = state.hunks.some(hunk => hunk.lines.some(line => line.startsWith('+')))
  const hasDeletions = state.hunks.some(hunk => hunk.lines.some(line => line.startsWith('-')))
  const oneSided = hasAdditions !== hasDeletions
  return <TextDiff diff={state} split={split && !oneSided} wrap={wrap} layer={comments} selection={selection} t={t} />
}

/** The kind a paired row carries: a deletion or addition on either side, otherwise context. */
function splitRowKind(row: SplitRow): DiffRow['kind'] {
  return row.left?.kind === 'del' ? 'del' : row.right?.kind === 'add' ? 'add' : 'context'
}

function hunkHeader(hunk: WorkspaceDiffHunk): string {
  return `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`
}

/**
 * The side-by-side view without wrapping: two columns that clip their long
 * lines and scroll together on both axes, so a long line on one side never
 * runs under the other and both sides show the same rows and columns of text.
 * Every line is one fixed-height row, which keeps the sides aligned.
 * The columns suppress elastic overscroll while retaining native in-range scrolling.
 */
function SplitColumns({ hunks, highlights, layer, selection, t }: {
  hunks: readonly WorkspaceDiffHunk[]
  highlights: readonly HunkHighlights[]
  layer: DiffCommentLayer | undefined
  selection: DiffSelectionLayer | undefined
} & PropsLocale<typeof NS>): ReactNode {
  const paired = useMemo(() => hunks.map(hunk => ({ header: hunkHeader(hunk), rows: splitRows(hunk) })), [hunks])
  const columns = useRef<Record<'left' | 'right', HTMLDivElement | null>>({ left: null, right: null })
  const offsets = useRef({ left: { scrollLeft: 0, scrollTop: 0 }, right: { scrollLeft: 0, scrollTop: 0 } })
  const follow = (side: 'left' | 'right') => (event: UIEvent<HTMLDivElement>): void => {
    const peer = side === 'left' ? 'right' : 'left'
    const other = columns.current[peer]
    /* v8 ignore next -- Both column refs are attached before browser scroll events can run. */
    if (other === null) return
    for (const axis of ['scrollLeft', 'scrollTop'] as const) {
      const value = event.currentTarget[axis]
      if (offsets.current[side][axis] === value) continue
      offsets.current[side][axis] = value
      other[axis] = value
      // Record the browser-clamped offset so its scroll event cannot pull the source back.
      offsets.current[peer][axis] = other[axis]
    }
  }
  // Inline cards would break the fixed row heights that keep the columns aligned, so they list below.
  const cards = layer === undefined ? [] : [
    ...layer.comments.map(comment => <CommentCard key={comment.id} comment={comment} layer={layer} t={t} />),
    ...layer.draft === undefined ? [] : [<DraftBox key="draft" draft={layer.draft} layer={layer} t={t} />],
  ]
  return (
    <>
      <div className={css.columns}>
        {(['left', 'right'] as const).map(side => (
          <div key={side} className={css.column} data-diff-side={side}
            ref={(element) => { columns.current[side] = element }} onScroll={follow(side)}>
            {paired.map((hunk, position) => (
              <section key={position} className={css.hunk}>
                {/* The actions sit in the right column only; the header keeps one height so the columns stay aligned. */}
                <HunkHeader text={hunk.header} actions={side === 'right' ? selection?.hunkActions(position) : undefined} />
                {hunk.rows.map((row, at) => {
                  const cell = row[side]
                  const sideOf = side === 'left' ? 'old' : 'new'
                  const spans = cell === undefined ? undefined : highlights[position]?.[sideOf]?.get(cell.no)
                  return (
                    <div key={at} className={`${css.sideLine} ${cell === undefined ? css.empty : css[cell.kind]}`} data-diff-line={splitRowKind(row)}
                      data-diff-selected={inDraft(layer, sideOf, cell?.no) || undefined}
                      data-diff-picked={isPicked(selection, position, sideOf, cell?.no) || undefined}>
                      <span className={css.number}>{cell?.no ?? ''}</span>
                      <DiffText text={cell?.text ?? ''} spans={spans} />
                      <AddComment layer={layer} side={sideOf} no={cell?.no} t={t} />
                      <PickLine selection={selection} hunk={position} side={sideOf} no={cell?.no} kind={cell?.kind} />
                    </div>
                  )
                })}
              </section>
            ))}
          </div>
        ))}
      </div>
      {cards.length > 0 && <div className={css.commentList} data-review-comment-list>{cards}</div>}
    </>
  )
}

/** The hunks of a text comparison with their line numbers, unified or side by side. */
function TextDiff({ diff, split, wrap, layer, selection, t }: {
  diff: Extract<ChangesDiff, { kind: 'text' }>
  split: boolean
  wrap: boolean
  layer: DiffCommentLayer | undefined
  selection: DiffSelectionLayer | undefined
} & PropsLocale<typeof NS>): ReactNode {
  const note = noteOf(diff)
  const { hunks, truncated } = useMemo(() => renderedHunks(diff.hunks), [diff.hunks])
  const highlighter = useCodeHighlighter(languageForPath(diff.path))
  const highlights = useMemo(() => hunks.map(hunk => hunkHighlights(hunk, highlighter)), [hunks, highlighter])
  const columns = split && !wrap
    ? <SplitColumns hunks={hunks} highlights={highlights} layer={layer} selection={selection} t={t} />
    : undefined
  return (
    <div className={css.body} data-review-view={split ? 'split' : 'unified'} data-review-wrap={wrap || undefined}>
      {note !== undefined && <p className={css.note} data-diff-note={hunks.length === 0 ? 'empty' : 'metadata'}>{t(note)}</p>}
      {diff.coarse && <p className={css.note} data-diff-coarse>{t('diff.coarse')}</p>}
      {truncated && <p className={css.note} data-diff-truncated>{t('diff.truncated', { count: String(MAX_RENDERED_LINES) })}</p>}
      {columns ?? hunks.map((hunk, position) => {
        const highlighted = highlights[position]
        return <section key={position} className={css.hunk}>
          <HunkHeader text={hunkHeader(hunk)} actions={selection?.hunkActions(position)} />
          {split ? splitRows(hunk).map((row, at) => (
            <Fragment key={at}>
              <div className={css.splitLine} data-diff-line={splitRowKind(row)}>
                <span className={`${css.cell} ${row.left === undefined ? css.empty : css[row.left.kind]}`}
                  data-diff-selected={inDraft(layer, 'old', row.left?.no) || undefined}
                  data-diff-picked={isPicked(selection, position, 'old', row.left?.no) || undefined}>
                  <span className={css.number}>{row.left?.no ?? ''}</span>
                  <DiffText text={row.left?.text ?? ''} spans={row.left === undefined ? undefined : highlighted?.old?.get(row.left.no)} />
                  <AddComment layer={layer} side="old" no={row.left?.no} t={t} />
                  <PickLine selection={selection} hunk={position} side="old" no={row.left?.no} kind={row.left?.kind} />
                </span>
                <span className={`${css.cell} ${row.right === undefined ? css.empty : css[row.right.kind]}`}
                  data-diff-selected={inDraft(layer, 'new', row.right?.no) || undefined}
                  data-diff-picked={isPicked(selection, position, 'new', row.right?.no) || undefined}>
                  <span className={css.number}>{row.right?.no ?? ''}</span>
                  <DiffText text={row.right?.text ?? ''} spans={row.right === undefined ? undefined : highlighted?.new?.get(row.right.no)} />
                  <AddComment layer={layer} side="new" no={row.right?.no} t={t} />
                  <PickLine selection={selection} hunk={position} side="new" no={row.right?.no} kind={row.right?.kind} />
                </span>
              </div>
              {cardsAt(layer, 'old', row.left?.no, t)}
              {cardsAt(layer, 'new', row.right?.no, t)}
            </Fragment>
          )) : hunkRows(hunk).map((row, at) => {
            // A deleted line is commented on the turn-start side; added and context lines on the turn-end side.
            const side: ReviewCommentSide = row.kind === 'del' ? 'old' : 'new'
            const no = side === 'old' ? row.old : row.new
            return (
              <Fragment key={at}>
                <div className={`${css.line} ${css[row.kind]}`} data-diff-line={row.kind}
                  data-diff-selected={inDraft(layer, side, no) || undefined}
                  data-diff-picked={isPicked(selection, position, side, no) || undefined}>
                  <span className={css.number}>{row.old ?? ''}</span>
                  <span className={css.number}>{row.new ?? ''}</span>
                  <span className={css.sign}>{row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '}</span>
                  <DiffText text={row.text} spans={row.kind === 'add' ? highlighted?.new?.get(row.new as number) : highlighted?.old?.get(row.old as number)} />
                  <AddComment layer={layer} side={side} no={no} t={t} />
                  <PickLine selection={selection} hunk={position} side={side} no={no} kind={row.kind} />
                </div>
                {row.kind === 'context' && cardsAt(layer, 'old', row.old, t)}
                {cardsAt(layer, side, no, t)}
              </Fragment>
            )
          })}
        </section>
      })}
    </div>
  )
}

/**
 * What a view that shows a file comparison in this form (Source Control) passes
 * when it renders the `deliverables.file.diff` slot.
 */
export interface FileDiffOwnerProps {
  readonly state: ChangesDiffState | undefined
  readonly split: boolean
  readonly wrap: boolean
  readonly retry: () => void
  /** Block and line actions over the comparison; omitted when it offers none. */
  readonly selection?: DiffSelectionLayer | undefined
}

/**
 * The `deliverables.file.diff` slot's entry: {@link FileDiff} with this plugin's copy.
 * @param props - the owner's comparison and the bound translate.
 * @returns the comparison.
 */
export function FileDiffSlot(props: PropsRuntime<'deliverables.file.diff'> & PropsLocale<typeof NS>): ReactNode {
  const { state, split, wrap, retry, selection, t } = props
  return <FileDiff state={state} split={split} wrap={wrap} retry={retry} selection={selection} t={t} />
}
