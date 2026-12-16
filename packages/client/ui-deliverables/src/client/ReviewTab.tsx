/**
 * The review tab: one turn's changed files behind a file selector, with the
 * selected file's turn-start and turn-end comparison drawn unified or side by
 * side, wrapped or scrolling, and controls to open the file itself. Lines take
 * comments that stay pending in the browser until Mod+Enter or "Send N
 * comments" delivers them as one user message (spec session/0003).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import {
  Button, IconChevronDownOutlineRegular, IconCompareSplitOutlineRegular, IconInspectOutlineRegular,
  IconNowrapFillRegular, IconWrapFillRegular, Menu, PathLabel, Tooltip,
} from '@squidharness/squid-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore } from '@squidharness/squid-client-ui-slots'
import type { ObservableSnapshot } from '@squidharness/squid-client-store'
import { fileAddressFor } from '@squidharness/squid-util-workspace-path'
import type { SessionId } from '@squidharness/squid-session/types'
import type { WorkspaceChangedFile } from '@squidharness/squid-workspace-changes/types'
import { changedFileUrl, changesDiffUrl, changesSummaryUrl, parseChangesReviewAddress } from '../changes.ts'
import type { ChangesDiffStore } from './changes-diff.ts'
import type { ChangesSummaryStore } from './changes-summary.ts'
import type { PresentedOpenController } from './present-open.ts'
import type { ChangesReviewParams } from './review-definition.ts'
import type { createReviewStore } from './review-store.ts'
import type { NS } from './locales.ts'
import { FileDiff, isModEnter, type DiffCommentDraft, type DiffCommentLayer } from './FileDiff.tsx'
import {
  diffRevision, quoteRange, sideLines, type ReviewComment, type ReviewCommentSide, type ReviewCommentsState,
} from './review-comments.ts'
import diffCss from './FileDiff.module.css'
import css from './ReviewTab.module.css'

const GROUPED = new Intl.NumberFormat('en-US')

/** Summary and comparison reads, desktop metadata, and the native open supplied by the plugin. */
export interface ReviewInjected {
  hooks: {
    changesSummary: ObservableSnapshot<ReturnType<ChangesSummaryStore['state']['getSnapshot']>>
    changesDiff: ObservableSnapshot<ReturnType<ChangesDiffStore['state']['getSnapshot']>>
    presentedOpen: ObservableSnapshot<ReturnType<PresentedOpenController['state']['getSnapshot']>>
    presentedHost: ObservableSnapshot<ReturnType<PresentedOpenController['host']['getSnapshot']>>
    /** Pending line comments by Session. */
    reviewComments: ObservableSnapshot<ReviewCommentsState>
  }
  /**
   * Keep one line comment as pending for a Session.
   * @param sessionId - the reviewed Session.
   * @param comment - anchor, review sequence, and text.
   */
  addReviewComment: (sessionId: SessionId, comment: Omit<ReviewComment, 'id'>) => void
  /**
   * Drop one pending comment.
   * @param sessionId - the reviewed Session.
   * @param id - the comment.
   */
  removeReviewComment: (sessionId: SessionId, id: string) => void
  /**
   * Send one review's pending comments as one user message, steering a running turn.
   * @param sessionId - the reviewed Session.
   * @param seq - the review's announcement sequence.
   * @param stale - whether a comment's anchor no longer matches its comparison.
   * @returns whether the Host admitted the message.
   */
  sendReviewComments: (sessionId: SessionId, seq: number, stale: (comment: ReviewComment) => boolean) => Promise<boolean>
  loadChangesSummary: ChangesSummaryStore['load']
  loadChangesDiff: ChangesDiffStore['load']
  reloadPresentedHost: PresentedOpenController['loadHost']
  openChanged: PresentedOpenController['openChanged']
}

/** The body's composed props: the tab it draws, its store, its injected face, and its copy. */
export type ReviewTabProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsStore<ReturnType<typeof createReviewStore>>
  & InjectFace<ReviewInjected> & PropsLocale<typeof NS> & PropsRenderSlots<'deliverables.review.file.actions'>

/** The file index a navigation names, when it names one. */
function navigatedIndex(params: unknown): number | undefined {
  const index = (params as ChangesReviewParams | undefined)?.index
  return typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 ? index : undefined
}

/** Added and deleted line counts in the card's colors. */
function Counts({ file, t }: { file: WorkspaceChangedFile } & PropsLocale<typeof NS>): ReactNode {
  if (file.binary === true) return <span className={css.label}>{t('changes.binary')}</span>
  if (file.oversized === true) return <span className={css.label}>{t('changes.oversized')}</span>
  return <>
    <span className={css.added}>{t('changes.added', { count: GROUPED.format(file.added) })}</span>
    <span className={css.deleted}>{t('changes.deleted', { count: GROUPED.format(file.deleted) })}</span>
  </>
}

/** The draft of a comment, with the file it belongs to and the line a Shift-click range extends from. */
interface TabDraft extends DiffCommentDraft {
  readonly path: string
  readonly anchor: number
}

const NO_COMMENTS: readonly ReviewComment[] = []

/**
 * The review type's body, registered under `sidebar.right.pane.tab` as `changes-review`.
 * @param props - composed slot props.
 * @returns the selected file's comparison behind the file selector, or the state that stands in for it.
 */
export function ReviewTab({
  useTabInfo, sessionId, useSessions, useStore, actions, useChangesSummary, useChangesDiff, usePresentedOpen, usePresentedHost,
  useReviewComments, addReviewComment, removeReviewComment, sendReviewComments,
  loadChangesSummary, loadChangesDiff, reloadPresentedHost, openChanged, t, renderSlot,
}: ReviewTabProps): ReactNode {
  const { tab } = useTabInfo()
  const { navigation, signal } = tab
  const coordinates = useMemo(() => parseChangesReviewAddress(tab.contentId), [tab.contentId])
  if (coordinates === undefined) throw new Error(`ui-deliverables: not a review address "${tab.contentId}"`)
  const { seq } = coordinates
  const cwd = useSessions(sessions => sessions.byId[sessionId]?.cwd)
  const summary = useChangesSummary(value => value[changesSummaryUrl(sessionId, seq)])
  const state = useStore(store => store.byTab[tab.id])
  const host = usePresentedHost(value => value)
  // Every navigation to this tab applies its file index once; the first one seeds the tab's choices.
  useEffect(() => {
    if (state?.navigated === navigation.revision) return
    actions.navigated(tab.id, navigation.revision, navigatedIndex(navigation.params) ?? state?.index ?? 0)
  }, [state, navigation.revision, navigation.params, actions, tab.id])
  useEffect(() => {
    const forget = (): void => { actions.forget(tab.id) }
    signal.addEventListener('abort', forget, { once: true })
    return () => { signal.removeEventListener('abort', forget) }
  }, [signal, actions, tab.id])
  useEffect(() => {
    if (summary === undefined) void loadChangesSummary(sessionId, seq)
  }, [summary, sessionId, seq, loadChangesSummary])
  useEffect(() => {
    if (host === null) void reloadPresentedHost()
  }, [host, reloadPresentedHost])
  const files = typeof summary === 'object' ? summary.files : []
  // A navigated index the summary does not list falls back to the first file.
  const index = state !== undefined && files[state.index] !== undefined ? state.index : 0
  const file = files[index]
  const diffState = useChangesDiff(value => file === undefined ? undefined : value[changesDiffUrl(sessionId, seq, index)])
  useEffect(() => {
    if (file !== undefined && diffState === undefined) void loadChangesDiff(sessionId, seq, index)
  }, [file, diffState, sessionId, seq, index, loadChangesDiff])
  const phase = usePresentedOpen(value => file === undefined ? undefined : value[changedFileUrl(sessionId, seq, index)])
  const [menuOpen, setMenuOpen] = useState(false)
  const split = state?.split === true
  const wrap = state?.wrap === true
  const native = host !== null && host !== 'error' && host.available && phase !== 'nativeUnavailable'
  const summaryState = summary === undefined || summary === 'loading' ? 'loading' : summary === 'missing' ? 'missing' : 'ready'
  const sessionComments = useReviewComments(value => value[sessionId]) ?? NO_COMMENTS
  const comments = useMemo(() => sessionComments.filter(comment => comment.seq === seq), [sessionComments, seq])
  const diffs = useChangesDiff(value => value)
  const [draft, setDraft] = useState<TabDraft | undefined>(undefined)
  const [sending, setSending] = useState(false)
  const [sendFailed, setSendFailed] = useState(false)
  const textDiff = typeof diffState === 'object' && diffState.kind === 'text' ? diffState : undefined
  // A comment is stale once the comparison its file shows now differs from the one it was written on.
  const stale = useCallback((comment: ReviewComment): boolean => {
    const at = files.findIndex(entry => entry.path === comment.path)
    const shown = at === -1 ? undefined : diffs[changesDiffUrl(sessionId, seq, at)]
    return typeof shown === 'object' && shown.kind === 'text' && diffRevision(shown.hunks) !== comment.revision
  }, [files, diffs, sessionId, seq])
  const saveDraft = (): void => {
    if (draft === undefined || textDiff === undefined || draft.text.trim() === '') return
    addReviewComment(sessionId, {
      path: draft.path, side: draft.side, start: draft.start, end: draft.end, seq, text: draft.text,
      revision: diffRevision(textDiff.hunks), quote: quoteRange(sideLines(textDiff.hunks, draft.side), draft.start, draft.end),
    })
    setDraft(undefined)
  }
  const sendAll = (): void => {
    if (sending) return
    saveDraft()
    setSending(true)
    setSendFailed(false)
    void sendReviewComments(sessionId, seq, stale).then(
      (admitted) => { setSendFailed(!admitted) },
      () => { setSendFailed(true) },
    ).finally(() => { setSending(false) })
  }
  const layer: DiffCommentLayer | undefined = file === undefined || textDiff === undefined ? undefined : {
    revision: diffRevision(textDiff.hunks),
    comments: comments.filter(comment => comment.path === file.path),
    draft: draft?.path === file.path ? draft : undefined,
    onLine: (side: ReviewCommentSide, no: number, extend: boolean) => {
      setDraft((current) => {
        if (extend && current !== undefined && current.path === file.path && current.side === side) {
          return { ...current, start: Math.min(current.anchor, no), end: Math.max(current.anchor, no) }
        }
        return { path: file.path, side, start: no, end: no, anchor: no, text: current?.text ?? '' }
      })
    },
    onDraftText: (text) => { setDraft(current => current === undefined ? current : { ...current, text }) },
    onDraftSave: saveDraft,
    onDraftCancel: () => { setDraft(undefined) },
    onSendAll: sendAll,
    onRemove: (id) => { removeReviewComment(sessionId, id) },
  }
  const pendingCount = comments.length + (draft !== undefined && draft.text.trim() !== '' ? 1 : 0)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!isModEnter(event) || pendingCount === 0) return
    event.preventDefault()
    sendAll()
  }
  return (
    <div className={`${diffCss.root} ${css.root}`} data-changes-review data-review-state={summaryState} onKeyDown={onKeyDown}>
      <div className={diffCss.header}>
        {file === undefined
          ? <span className={css.selectorLabel}>{t('review.title', { turn: String(coordinates.turn) })}</span>
          : <Menu className={css.selector} open={menuOpen} autoFocus portal align="start" dense onClose={() => { setMenuOpen(false) }}
            anchor={<button type="button" className={css.selectorButton} aria-haspopup="menu" aria-expanded={menuOpen}
              aria-label={t('review.selectFile')} title={file.display} data-review-file={file.path}
              onClick={() => { setMenuOpen(value => !value) }}>
              <PathLabel path={file.display} />
              <IconChevronDownOutlineRegular size={12} />
            </button>}
            items={files.map((entry, at) => ({ id: String(at), label: <span className={css.item}>
              <span className={css.itemPath}>{entry.display}</span>
              <span className={css.itemCounts}><Counts file={entry} t={t} /></span>
            </span> }))}
            selectedId={String(index)}
            onSelect={(id) => { actions.selected(tab.id, Number(id)); setMenuOpen(false) }} />}
        {file !== undefined && <span className={css.counts}><Counts file={file} t={t} /></span>}
        <span className={css.tools}>
          <Tooltip label={t(split ? 'review.unified' : 'review.split')} side="bottom" delayMs={500}>
            <button type="button" className={css.tool} aria-pressed={split} aria-label={t('review.splitAria')} data-review-tool="split"
              onClick={() => { actions.toggledSplit(tab.id) }}>
              <IconCompareSplitOutlineRegular className={css.compareIcon} />
            </button>
          </Tooltip>
          <Tooltip label={t(wrap ? 'review.nowrap' : 'review.wrap')} side="bottom" delayMs={500}>
            <button type="button" className={css.tool} aria-pressed={wrap} aria-label={t('review.wrapAria')} data-review-tool="wrap"
              onClick={() => { actions.toggledWrap(tab.id) }}>
              {wrap ? <IconNowrapFillRegular /> : <IconWrapFillRegular />}
            </button>
          </Tooltip>
          {file !== undefined && <Tooltip label={t('review.openFile')} side="bottom" delayMs={500}>
            <button type="button" className={css.tool} aria-label={t('review.openFileAria', { name: file.display })} data-review-tool="open-file"
              onClick={() => { tab.actions.openResource(fileAddressFor(sessionId, cwd, file.path)) }}><IconInspectOutlineRegular /></button>
          </Tooltip>}
          {file !== undefined && renderSlot('deliverables.review.file.actions', {
            actionUrl: changedFileUrl(sessionId, seq, index), available: native,
            pending: phase === 'opening' || phase === 'revealing',
            onAction: (action, application) => openChanged(sessionId, seq, index, action, application),
          })}
        </span>
      </div>
      {(comments.length > 0 || sendFailed) && <div className={css.commentBar} data-review-comment-bar>
        <span className={css.commentCount} data-review-comment-count={comments.length}>
          {t('review.comment.count', { count: String(comments.length) })}
        </span>
        {sendFailed && <span className={css.commentFailed} role="alert">{t('review.comment.sendFailed')}</span>}
        {comments.length > 0 && <Button size="sm" variant="primary" disabled={sending} onClick={sendAll}
          aria-keyshortcuts="Control+Enter Meta+Enter">
          {t(comments.length === 1 ? 'review.comment.sendOne' : 'review.comment.send', { count: String(comments.length) })}
        </Button>}
      </div>}
      {summaryState === 'loading' && <p className={diffCss.status} role="status">{t('diff.loading')}</p>}
      {summaryState === 'missing' && <p className={diffCss.status}>{t('diff.missing')}</p>}
      {file !== undefined && <FileDiff state={diffState} split={split} wrap={wrap} t={t} comments={layer}
        retry={() => { void loadChangesDiff(sessionId, seq, index) }} />}
    </div>
  )
}
