/**
 * Mounts the Source Control body against a fixed snapshot and recorded Host
 * calls, for the operation tests (spec 0006 AC-5, AC-7 to AC-10), the Graph
 * (spec 0007 AC-1) and the generated commit message (spec 0007 AC-7).
 */
import { act, render } from '@testing-library/react'
import { vi } from 'vitest'
import type { SessionListState } from '@squidharness/squid-api-session-controller/client'
import type {
  ScmHistory, ScmMessageChunk, ScmMessageModel, ScmRefList, ScmRepositorySnapshot, ScmSnapshot,
} from '@squidharness/squid-api-source-control/types'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import type { PaneId, SidebarRightTabActions, SidebarRightTabInfo, TabId } from '@squidharness/squid-client-ui-sidebar-right/client'
import type { SessionId } from '@squidharness/squid-session/types'
import { en } from '../src/client/locales.ts'
import type { ScmOperation, ScmOperationResult } from '../src/client/remote.ts'
import { SourceControlBody, type SourceControlBodyProps } from '../src/client/SourceControlBody.tsx'

/** The Session every mount uses. */
export const SESSION = 's-ops' as SessionId
/** The repository root every mount uses. */
export const ROOT = '/work/app'

/** A trusted repository on `main` with one staged and two unstaged changes. */
export const REPOSITORY: ScmRepositorySnapshot = {
  kind: 'repository',
  root: ROOT,
  head: { kind: 'branch', name: 'main', upstream: 'origin/main', ahead: 0, behind: 0 },
  stashCount: 0,
  truncated: false,
  trusted: true,
  groups: {
    merge: [],
    index: [{ path: 'src/a.ts', status: 'modified' }],
    workingTree: [
      { path: 'src/b.ts', status: 'modified' },
      { path: 'notes.txt', status: 'untracked' },
    ],
  },
}

/** What a mount recorded. */
export interface Mounted {
  readonly operations: ScmOperation[]
  readonly openResource: ReturnType<typeof vi.fn<SidebarRightTabActions['openResource']>>
  readonly openConnectors: ReturnType<typeof vi.fn<() => void>>
  /** The `skip` of every history read. */
  readonly historyReads: number[]
  /** The signal of every generated-message request. */
  readonly generations: AbortSignal[]
}

/** The model every mount names unless told otherwise. */
export const MODEL: ScmMessageModel = { kind: 'ready', provider: 'fixture', model: 'fixture-model' }

/** Options of a mount. */
export interface MountOptions {
  readonly snapshot?: ScmSnapshot
  /** The answer to each operation; success by default. */
  readonly answer?: (operation: ScmOperation) => ScmOperationResult
  readonly refs?: ScmRefList
  /** The Graph's pages, by `skip`; an empty history by default. */
  readonly history?: (skip: number) => ScmHistory | undefined
  /** The model a generated message comes from; {@link MODEL} by default. */
  readonly model?: ScmMessageModel
  /** The stream of a generated message; one short message by default. */
  readonly generate?: (signal: AbortSignal) => AsyncIterable<ScmMessageChunk>
  /** The view's copy; the English dictionary by default. */
  readonly t?: SourceControlBodyProps['t']
}

/**
 * A finished generated message.
 * @param pieces - the text pieces.
 * @returns the stream.
 */
export function streamOf(...pieces: string[]): AsyncIterable<ScmMessageChunk> {
  return (async function* () {
    yield { kind: 'start', provider: 'fixture', model: 'fixture-model', truncated: false }
    for (const text of pieces) yield { kind: 'text', text }
    yield { kind: 'done' }
  })()
}

const controllers: AbortController[] = []

/** Abort every mount's lifetime; call after each test. */
export function abortMounts(): void {
  for (const controller of controllers.splice(0)) controller.abort()
}

/**
 * Mount the body.
 * @param options - the snapshot, the operation answers and the refs.
 * @returns what the mount records.
 */
export function mount(options: MountOptions = {}): Mounted {
  const controller = new AbortController()
  controllers.push(controller)
  const snapshot = options.snapshot ?? REPOSITORY
  const operations: ScmOperation[] = []
  const openResource = vi.fn<SidebarRightTabActions['openResource']>()
  const openConnectors = vi.fn<() => void>()
  const historyReads: number[] = []
  const generations: AbortSignal[] = []
  const sessions = { byId: { [SESSION]: { cwd: ROOT } } } as Pick<SessionListState, 'byId'>
  const info: SidebarRightTabInfo = {
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: 'pane-1' as PaneId },
    tab: {
      id: 'tab-ops' as TabId, kind: 'source-control', contentId: 'source-control', title: en['type.label'], visible: true,
      navigation: { address: 'source-control', params: undefined, revision: 1 },
      signal: controller.signal,
      actions: { bindCommands: vi.fn(() => vi.fn()), openResource, openTab: vi.fn(), close: vi.fn() },
    },
  }
  const props: Partial<SourceControlBodyProps> = {
    useTabInfo: () => info,
    sessionId: SESSION,
    useSessions: (<S,>(select: (state: SessionListState) => S) => select(sessions as SessionListState)),
    follow: () => ({ async *[Symbol.asyncIterator]() { yield snapshot } }),
    refresh: vi.fn(() => Promise.resolve(undefined)),
    diff: vi.fn(() => Promise.resolve(undefined)),
    refs: vi.fn(() => Promise.resolve(options.refs ?? { refs: [], remotes: ['origin'] })),
    operate: vi.fn((_sessionId: SessionId, operation: ScmOperation): Promise<ScmOperationResult> => {
      operations.push(operation)
      return Promise.resolve(options.answer?.(operation) ?? { ok: true })
    }),
    history: vi.fn((_sessionId: SessionId, skip: number) => {
      historyReads.push(skip)
      const empty: ScmHistory = { commits: [], incoming: [], outgoing: [], more: false }
      return Promise.resolve(options.history === undefined ? empty : options.history(skip))
    }),
    commitChanges: vi.fn(() => Promise.resolve([])),
    messageModel: vi.fn(() => Promise.resolve(options.model ?? MODEL)),
    generateMessage: vi.fn((_sessionId: SessionId, signal: AbortSignal) => {
      generations.push(signal)
      return options.generate?.(signal) ?? streamOf('Add a feature')
    }),
    openConnectors,
    t: options.t ?? makeTranslate(en),
  }
  render(<SourceControlBody {...props as SourceControlBodyProps} />)
  return { operations, openResource, openConnectors, historyReads, generations }
}

/** Let pending promises (the follow, an operation) settle. */
export async function settle(): Promise<void> {
  for (let round = 0; round < 4; round++) await act(async () => { await Promise.resolve() })
}
