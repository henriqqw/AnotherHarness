// @vitest-environment jsdom
/** Line comments in the review tab (spec session/0003): anchoring, sending, steering, and reload survival. */
import { renderFileActions } from './file-actions.tsx'
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionListState } from '@squidharness/squid-api-session-controller/client'
import type { TabId } from '@squidharness/squid-client-ui-dockkit'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import { SessionId } from '@squidharness/squid-session/types'
import { changesDiffUrl, changesReviewAddress, changesSummaryUrl, type ChangesDiff, type ChangesSummary } from '../src/changes.ts'
import { ChangesDiffStore } from '../src/client/changes-diff.ts'
import { ChangesSummaryStore } from '../src/client/changes-summary.ts'
import { PresentedOpenController } from '../src/client/present-open.ts'
import { ReviewTab, type ReviewInjected, type ReviewTabProps } from '../src/client/ReviewTab.tsx'
import { createReviewStore } from '../src/client/review-store.ts'
import {
  composeReviewMessage, diffRevision, parseStoredComments, REVIEW_COMMENTS_STORAGE_KEY, ReviewCommentsController,
  reviewDeliveryMode, type ReviewComment, type ReviewCommentStorage, type ReviewCommentTarget,
} from '../src/client/review-comments.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const SESSION = SessionId('viewed')
const TAB = 'tab-1' as TabId
const COORDINATES = { sessionId: SESSION, seq: 5, turn: 2 }
const ADDRESS = changesReviewAddress(COORDINATES)

const summary: ChangesSummary = {
  turn: 2, total: 2, added: 2, deleted: 1,
  files: [
    { path: 'src/app/main.ts', display: 'src/app/main.ts', added: 2, deleted: 1 },
    { path: 'notes.txt', display: 'notes.txt', added: 1, deleted: 1 },
  ],
}

const text: ChangesDiff = {
  kind: 'text', path: 'src/app/main.ts', display: 'src/app/main.ts', before: true, after: true, coarse: false,
  hunks: [{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 4, lines: [' a', '-b', '+B', '+c', ' d'] }],
}

/** In-memory browser storage. */
function memoryStorage(initial: Record<string, string> = {}): ReviewCommentStorage & { values: Map<string, string> } {
  const values = new Map(Object.entries(initial))
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
  }
}

function hookOf<T>(inst: { subscribe: (fn: () => void) => () => void; getSnapshot: () => T }) {
  return function useSelector<S>(sel: (s: T) => S): S {
    return sel(useSyncExternalStore(inst.subscribe, inst.getSnapshot))
  }
}

function mount(comments: ReviewCommentsController, send?: ReviewInjected['sendReviewComments']) {
  const summaries = new ChangesSummaryStore()
  summaries.state.set({ [changesSummaryUrl(SESSION, 5)]: summary })
  const diffs = new ChangesDiffStore()
  diffs.state.set({ [changesDiffUrl(SESSION, 5, 0)]: text })
  const controller = new PresentedOpenController()
  const store = createReviewStore().create()
  const sessions: SessionListState = {
    ids: [SESSION],
    byId: { [SESSION]: { id: SESSION, displayTitle: 'Workspace', cwd: '/work/app', running: false, retainedBy: {}, blank: false, updatedAt: 0 } },
    phase: 'ready', projectionsBySession: {},
  }
  const sendReviewComments = vi.fn<ReviewInjected['sendReviewComments']>(send ?? (() => Promise.resolve(true)))
  const runtime = {
    renderSlot: renderFileActions,
    useTabInfo: () => ({
      sidebar: { expanded: true, fullscreen: false }, panel: { id: 'pane-1' },
      tab: {
        id: TAB, kind: 'changes-review', contentId: ADDRESS, title: 'Review', visible: true,
        navigation: { address: ADDRESS, params: undefined, revision: 1 }, signal: new AbortController().signal,
        actions: { openResource: vi.fn(), openTab: vi.fn(), close: vi.fn() },
      },
    }),
    sessionId: SESSION,
    useSessions: <T,>(select: (state: SessionListState) => T): T => select(sessions),
    useStore: hookOf(store),
    actions: store.actions,
    useChangesSummary: hookOf(summaries.state),
    useChangesDiff: hookOf(diffs.state),
    usePresentedOpen: hookOf(controller.state),
    usePresentedHost: hookOf(controller.host),
    useReviewComments: hookOf(comments.state),
    loadChangesSummary: vi.fn(() => Promise.resolve()),
    loadChangesDiff: vi.fn(() => Promise.resolve()),
    reloadPresentedHost: vi.fn(() => Promise.resolve()),
    openChanged: vi.fn(() => Promise.resolve(null)),
    addReviewComment: (sessionId, comment) => { comments.add(sessionId, comment) },
    removeReviewComment: (sessionId, id) => { comments.remove(sessionId, id) },
    sendReviewComments,
    t: makeTranslate(en),
  } as ReviewTabProps
  const view = render(<ReviewTab {...runtime} />)
  return { view, store, diffs, sendReviewComments }
}

function addButton(container: HTMLElement, anchor: string): HTMLElement {
  const button = container.querySelector<HTMLElement>(`[data-review-comment-add="${anchor}"]`)
  if (button === null) throw new Error(`no comment control for ${anchor}`)
  return button
}

function comment(overrides: Partial<ReviewComment> = {}): ReviewComment {
  return {
    id: 'c1', path: 'src/app/main.ts', side: 'new', start: 2, end: 3, seq: 5,
    revision: diffRevision(text.kind === 'text' ? text.hunks : []), quote: ['B', 'c'], text: 'rename this', ...overrides,
  }
}

describe('review line comments', () => {
  it('AC-1: keeps a comment on a line range as pending with its file, side and lines', () => {
    const comments = new ReviewCommentsController(memoryStorage(), () => 1)
    const { view } = mount(comments)
    // Unified view: added and context lines comment on the turn-end side, deleted lines on the turn-start side.
    fireEvent.click(view.getByRole('button', { name: en['review.splitAria'] }))
    expect(addButton(view.container, 'old:2').getAttribute('aria-label')).toBe('Comment on line 2 (Shift-click to select a range)')
    // The control draws its glyph in CSS, so the line text stays the line's own.
    expect(view.container.querySelectorAll('[data-diff-line]')[1]?.textContent).toBe('2-b')
    fireEvent.click(addButton(view.container, 'new:2'))
    fireEvent.click(addButton(view.container, 'new:3'), { shiftKey: true })
    const input = view.getByRole('textbox', { name: en['review.comment.input'] })
    expect(view.getByText('after L2-L3')).toBeTruthy()
    expect([...view.container.querySelectorAll('[data-diff-selected]')]).toHaveLength(2)
    fireEvent.change(input, { target: { value: '  rename this  ' } })
    fireEvent.click(view.getByRole('button', { name: en['review.comment.save'] }))
    const pending = comments.state.getSnapshot()[SESSION]
    expect(pending).toEqual([{
      id: expect.any(String) as string, path: 'src/app/main.ts', side: 'new', start: 2, end: 3, seq: 5,
      revision: diffRevision(text.kind === 'text' ? text.hunks : []), quote: ['B', 'c'], text: 'rename this',
    }])
    expect(view.container.querySelector('[data-review-comment-count]')?.textContent).toBe('1 pending')
    expect(view.getByRole('button', { name: 'Send 1 comment' })).toBeTruthy()

    // The split view anchors the left column on the turn-start side; Escape drops a draft.
    fireEvent.click(view.getByRole('button', { name: en['review.splitAria'] }))
    fireEvent.click(addButton(view.container, 'old:2'))
    expect(view.getByText('before L2')).toBeTruthy()
    fireEvent.keyDown(view.getByRole('textbox', { name: en['review.comment.input'] }), { key: 'Escape' })
    expect(view.queryByRole('textbox')).toBeNull()

    // A blank comment is never kept, and a pending one can be deleted.
    expect(comments.add(SESSION, { ...comment(), text: '   ' })).toBeUndefined()
    fireEvent.click(view.getByRole('button', { name: en['review.comment.remove'] }))
    expect(comments.state.getSnapshot()[SESSION]).toBeUndefined()
  })

  it('AC-1: marks a comment whose comparison changed and keeps its quoted text', () => {
    const comments = new ReviewCommentsController(memoryStorage())
    comments.add(SESSION, { ...comment(), revision: 'older000', quote: ['B (as it was)'] })
    const { view } = mount(comments)
    fireEvent.click(view.getByRole('button', { name: en['review.splitAria'] }))
    expect(view.getByRole('note').textContent).toBe(en['review.comment.stale'])
    expect(view.getByText('B (as it was)')).toBeTruthy()
  })

  it('AC-2: composes every pending comment with its anchor into one message', () => {
    const message = composeReviewMessage([
      comment(),
      comment({ id: 'c2', path: 'notes.txt', side: 'old', start: 7, end: 7, quote: ['old line'], text: 'why remove?\nkeep it' }),
    ], entry => entry.id === 'c2')
    expect(message).toBe([
      'Review comments on your changes (2):',
      '',
      '1. src/app/main.ts:L2-L3 (after)\n   > B\n   > c\n   rename this',
      '',
      '2. notes.txt:L7 (before) [the diff changed since this comment]\n   > old line\n   why remove?\n   keep it',
    ].join('\n'))
    expect(composeReviewMessage([comment()])).toMatch(/^Review comment on your changes:\n\n1\. /u)
  })

  it('AC-3: a running turn receives the comments as a steer, an idle Session a new turn', async () => {
    expect(reviewDeliveryMode(true)).toBe('steer')
    expect(reviewDeliveryMode(false)).toBe('queue')
    const comments = new ReviewCommentsController(memoryStorage())
    comments.add(SESSION, comment())
    comments.add(SESSION, comment({ seq: 9, text: 'another review' }))
    const prompt = vi.fn<ReviewCommentTarget['prompt']>(() => Promise.resolve(true))
    const running = { running: () => true, prompt }
    expect(await comments.send(SESSION, 5, running)).toBe(true)
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(prompt).toHaveBeenCalledWith(composeReviewMessage([comment()]), 'steer')
    // Only the sent review clears; the other review's comment stays pending.
    expect(comments.state.getSnapshot()[SESSION]?.map(entry => entry.seq)).toEqual([9])
    expect(await comments.send(SESSION, 5, running)).toBe(false)
    expect(await comments.send(SESSION, 9, { running: () => false, prompt })).toBe(true)
    expect(prompt).toHaveBeenLastCalledWith(expect.any(String), 'queue')

    // A refused message keeps every comment, and a second send waits for the first.
    comments.add(SESSION, comment())
    let admit: (value: boolean) => void = () => {}
    const slow = vi.fn<ReviewCommentTarget['prompt']>(() => new Promise((resolve) => { admit = resolve }))
    const first = comments.send(SESSION, 5, { running: () => true, prompt: slow })
    expect(await comments.send(SESSION, 5, { running: () => true, prompt: slow })).toBe(false)
    admit(false)
    expect(await first).toBe(false)
    expect(comments.state.getSnapshot()[SESSION]).toHaveLength(1)
  })

  it('AC-3: Mod+Enter in the review tab sends the pending comments, including the open draft', async () => {
    const comments = new ReviewCommentsController(memoryStorage())
    comments.add(SESSION, comment())
    const { view, sendReviewComments } = mount(comments)
    fireEvent.click(view.getByRole('button', { name: en['review.splitAria'] }))
    fireEvent.click(addButton(view.container, 'new:4'))
    fireEvent.change(view.getByRole('textbox', { name: en['review.comment.input'] }), { target: { value: 'and this' } })
    await act(async () => {
      fireEvent.keyDown(view.getByRole('textbox', { name: en['review.comment.input'] }), { key: 'Enter', ctrlKey: true })
      await Promise.resolve()
    })
    expect(sendReviewComments).toHaveBeenCalledTimes(1)
    expect(sendReviewComments.mock.calls[0]?.slice(0, 2)).toEqual([SESSION, 5])
    expect(comments.state.getSnapshot()[SESSION]?.map(entry => entry.text)).toEqual(['rename this', 'and this'])
    const stale = sendReviewComments.mock.calls[0]![2]
    expect(stale(comment())).toBe(false)
    expect(stale(comment({ revision: 'older000' }))).toBe(true)
    expect(stale(comment({ path: 'gone.ts' }))).toBe(false)

    // The send button does the same from the strip; a refused send says so and keeps the comments.
    sendReviewComments.mockResolvedValueOnce(false)
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: 'Send 2 comments' }))
      await Promise.resolve()
    })
    expect(view.getByRole('alert').textContent).toBe(en['review.comment.sendFailed'])
    sendReviewComments.mockRejectedValueOnce(new Error('offline'))
    await act(async () => {
      fireEvent.keyDown(view.getByRole('button', { name: 'Send 2 comments' }), { key: 'Enter', metaKey: true })
      await Promise.resolve()
    })
    expect(sendReviewComments).toHaveBeenCalledTimes(3)
  })

  it('AC-4: pending comments survive a reload in this browser, and malformed entries are dropped', () => {
    const storage = memoryStorage()
    const before = new ReviewCommentsController(storage)
    before.add(SESSION, comment())
    expect(JSON.parse(storage.values.get(REVIEW_COMMENTS_STORAGE_KEY)!)).toHaveProperty(SESSION)
    const after = new ReviewCommentsController(storage)
    expect(after.state.getSnapshot()[SESSION]?.map(entry => entry.text)).toEqual(['rename this'])
    const { view } = mount(after)
    expect(view.container.querySelector('[data-review-comment-count]')?.textContent).toBe('1 pending')

    expect(parseStoredComments(null)).toEqual({})
    expect(parseStoredComments('{')).toEqual({})
    expect(parseStoredComments('[]')).toEqual({})
    expect(parseStoredComments(JSON.stringify({
      a: 'nope', b: [{ ...comment(), start: 4, end: 2 }, { ...comment(), text: ' ' }, null], c: [comment()],
    }))).toEqual({ c: [comment()] })
    // Blocked storage keeps the comments for the page.
    const blocked = new ReviewCommentsController({
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') },
    })
    expect(blocked.add(SESSION, comment())?.text).toBe('rename this')
    expect(new ReviewCommentsController(undefined).state.getSnapshot()).toEqual({})
  })
})
