/**
 * Mounts one comparison tab against a fixed snapshot, a scripted comparison,
 * scripted conflict reads and recorded operations, for the block, line and
 * conflict action tests (specs/workspace/0007 AC-3 to AC-6).
 */
import { act, fireEvent, render } from '@testing-library/react'
import { vi } from 'vitest'
import type { SessionListState } from '@squidharness/squid-api-session-controller/client'
import type { ScmConflictRead, ScmDiffRequest, ScmDiffResult, ScmDiffSide, ScmSnapshot } from '@squidharness/squid-api-source-control/types'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import { FileDiff } from '@squidharness/squid-client-ui-deliverables/src/client/FileDiff.tsx'
import { en as deliverablesEn } from '@squidharness/squid-client-ui-deliverables/src/client/locales.ts'
import type { TranslateNS } from '@squidharness/squid-client-ui-slots'
import type { PaneId, SidebarRightTabInfo, TabId } from '@squidharness/squid-client-ui-sidebar-right/client'
import { scmDiffAddress } from '../src/client/diff-address.ts'
import { DiffBody, type DiffBodyProps } from '../src/client/DiffBody.tsx'
import { en } from '../src/client/locales.ts'
import type { ScmOperation, ScmOperationResult } from '../src/client/remote.ts'
import { REPOSITORY, SESSION, settle } from './harness.tsx'

/**
 * The comparison slot as the deliverables plugin fills it in the app: the same `FileDiff`.
 * @param diffT - the comparison's copy; the English dictionary by default.
 * @returns the `renderSlot` a comparison tab receives.
 */
export function fileDiffSlot(diffT: TranslateNS<'deliverables'> = makeTranslate(deliverablesEn)): DiffBodyProps['renderSlot'] {
  return ((_name: 'deliverables.file.diff', owner: Omit<Parameters<typeof FileDiff>[0], 't'>) =>
    <FileDiff {...owner} t={diffT} />) as DiffBodyProps['renderSlot']
}

/** How a comparison tab is mounted. */
export interface DiffMountOptions {
  readonly side?: ScmDiffSide
  readonly path?: string
  /** The comparison every read answers. */
  readonly answer?: ScmDiffResult
  /** The snapshot the follow sends; the harness repository by default. */
  readonly snapshot?: ScmSnapshot
  readonly trusted?: boolean
  /** The conflict read after each operation: the first before any runs, the last once they run out. */
  readonly conflictReads?: readonly ScmConflictRead[]
  /** The answers of successive operations; success once they run out. */
  readonly results?: readonly ScmOperationResult[]
  /** The view's copy and the comparison's; the English dictionaries by default. */
  readonly t?: DiffBodyProps['t']
  readonly diffT?: TranslateNS<'deliverables'>
}

/**
 * Mount a comparison tab.
 * @param options - the side, path, answers and trust.
 * @returns the recorded reads and operations, and a stop for the tab's lifetime.
 */
export function mountDiff(options: DiffMountOptions = {}) {
  const controller = new AbortController()
  const base = options.snapshot ?? REPOSITORY
  const snapshot: ScmSnapshot = base.kind === 'repository' ? { ...base, trusted: options.trusted ?? true } : base
  const follow = vi.fn((_sessionId: unknown, signal: AbortSignal): AsyncIterable<ScmSnapshot> => ({
    async *[Symbol.asyncIterator]() {
      yield snapshot
      await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
    },
  }))
  const answer: ScmDiffResult = options.answer ?? {
    kind: 'text', path: options.path ?? 'src/b.ts', display: options.path ?? 'src/b.ts', before: true, after: true, coarse: false, hunks: [],
  }
  const diff = vi.fn((_sessionId: unknown, _request: ScmDiffRequest) => Promise.resolve(answer))
  const reads = options.conflictReads ?? []
  const results = [...options.results ?? []]
  const operations: ScmOperation[] = []
  const conflicts = vi.fn((_sessionId: unknown, _path: string) =>
    Promise.resolve(reads[Math.min(operations.length, reads.length - 1)]))
  const operate = vi.fn((_sessionId: unknown, operation: ScmOperation) => {
    operations.push(operation)
    return Promise.resolve(results.shift() ?? { ok: true as const })
  })
  const address = scmDiffAddress({ sessionId: SESSION, side: options.side ?? 'working-tree', path: options.path ?? 'src/b.ts' })
  const info: SidebarRightTabInfo = {
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: 'pane-1' as PaneId },
    tab: {
      id: 'tab-1' as TabId, kind: 'scm-diff', contentId: address, title: 'b.ts', visible: true,
      navigation: { address, params: undefined, revision: 1 },
      signal: controller.signal,
      actions: { bindCommands: vi.fn(() => vi.fn()), openResource: vi.fn(), openTab: vi.fn(), close: vi.fn() },
    },
  }
  const sessions = { byId: { [SESSION]: { cwd: '/work/app' } } } as Pick<SessionListState, 'byId'>
  const props: Partial<DiffBodyProps> = {
    useTabInfo: () => info,
    sessionId: SESSION,
    useSessions: (<S,>(select: (state: SessionListState) => S) => select(sessions as SessionListState)),
    follow, diff, conflicts, operate,
    refresh: vi.fn(() => Promise.resolve(undefined)),
    renderSlot: fileDiffSlot(options.diffT),
    t: options.t ?? makeTranslate(en),
  }
  render(<DiffBody {...props as DiffBodyProps} />)
  return { diff, conflicts, operations, stop: () => { controller.abort() } }
}

/**
 * Click and let the answers settle.
 * @param element - the element.
 * @param init - modifier keys.
 */
export async function press(element: HTMLElement, init: { shiftKey?: boolean } = {}): Promise<void> {
  await act(async () => { fireEvent.click(element, init) })
  await settle()
}

/**
 * The open dialog's own Cancel answer, not the close control that shares its name.
 * @returns the button.
 */
export function dialogCancel(): HTMLElement {
  const cancel = document.querySelector<HTMLElement>('[data-scm-dialog-cancel]')
  if (cancel === null) throw new Error('no Cancel answer')
  return cancel
}
