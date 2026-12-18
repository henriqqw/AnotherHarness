// @vitest-environment jsdom
/** specs/workspace/0006 AC-4 (view): the Source Control body draws each snapshot the follow sends. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionListState } from '@squidharness/squid-api-session-controller/client'
import type { ScmRepositorySnapshot, ScmSnapshot } from '@squidharness/squid-api-source-control/types'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import type { PaneId, SidebarRightTabActions, SidebarRightTabInfo, TabId } from '@squidharness/squid-client-ui-sidebar-right/client'
import type { SessionId } from '@squidharness/squid-session/types'
import { absolutePathOf, changeCount, groupsOf, splitPath } from '../src/client/model.ts'
import { scmDiffAddress } from '../src/client/diff-address.ts'
import { SourceControlBody, type SourceControlBodyProps } from '../src/client/SourceControlBody.tsx'
import { en } from '../src/client/locales.ts'

const SESSION = 's-test' as SessionId
const ROOT = '/work/app'

const REPOSITORY: ScmRepositorySnapshot = {
  kind: 'repository',
  trusted: true,
  root: ROOT,
  head: { kind: 'branch', name: 'main', upstream: 'origin/main', ahead: 2, behind: 1 },
  stashCount: 0,
  truncated: false,
  groups: {
    merge: [],
    index: [{ path: 'src/new name.ts', origPath: 'src/old.ts', status: 'renamed' }],
    workingTree: [
      { path: 'src/new name.ts', status: 'modified' },
      { path: 'gone.txt', status: 'deleted' },
      { path: 'notes.md', status: 'untracked' },
    ],
  },
}

/** A follow the test pushes snapshots into. */
function scriptedFollow() {
  let push: ((snapshot: ScmSnapshot) => void) | undefined
  const follow = vi.fn((_sessionId: SessionId, signal: AbortSignal): AsyncIterable<ScmSnapshot> => ({
    async *[Symbol.asyncIterator]() {
      const queue: ScmSnapshot[] = []
      let wake: (() => void) | undefined
      push = (snapshot) => { queue.push(snapshot); wake?.() }
      signal.addEventListener('abort', () => wake?.(), { once: true })
      while (!signal.aborted) {
        const next = queue.shift()
        if (next !== undefined) { yield next; continue }
        await new Promise<void>((resolve) => { wake = resolve })
      }
    },
  }))
  return { follow, send: async (snapshot: ScmSnapshot) => { await act(async () => { push?.(snapshot); await Promise.resolve() }) } }
}

const controllers: AbortController[] = []
afterEach(() => {
  cleanup()
  for (const controller of controllers.splice(0)) controller.abort()
})

function mount(cwd: string | null = ROOT) {
  const controller = new AbortController()
  controllers.push(controller)
  const { follow, send } = scriptedFollow()
  const refresh = vi.fn((_sessionId: SessionId) => Promise.resolve<ScmSnapshot | undefined>(REPOSITORY))
  const openResource = vi.fn<SidebarRightTabActions['openResource']>()
  const sessions: Pick<SessionListState, 'byId'> = { byId: cwd === null ? {} : { [SESSION]: { cwd } } } as Pick<SessionListState, 'byId'>
  const info: SidebarRightTabInfo = {
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: 'pane-1' as PaneId },
    tab: {
      id: 'tab-1' as TabId, kind: 'source-control', contentId: 'source-control', title: en['type.label'], visible: true,
      navigation: { address: 'source-control', params: undefined, revision: 1 },
      signal: controller.signal,
      actions: { bindCommands: vi.fn(() => vi.fn()), openResource, openTab: vi.fn(), close: vi.fn() },
    },
  }
  const props: Partial<SourceControlBodyProps> = {
    useTabInfo: () => info,
    sessionId: SESSION,
    useSessions: (<S,>(select: (state: SessionListState) => S) => select(sessions as SessionListState)),
    follow,
    refresh,
    diff: vi.fn(() => Promise.resolve(undefined)),
    messageModel: vi.fn(() => Promise.resolve({ kind: 'unavailable' as const })),
    generateMessage: vi.fn(() => ({ async *[Symbol.asyncIterator]() { /* nothing is generated here */ } })),
    t: makeTranslate(en),
  }
  render(<SourceControlBody {...props as SourceControlBodyProps} />)
  return { follow, send, refresh, openResource }
}

describe('Source Control body', () => {
  it('shows the branch, sync counts, and VS Code\'s groups with their letters', async () => {
    const { send } = mount()
    expect(screen.getByText(en.loading)).toBeTruthy()
    await send(REPOSITORY)
    expect(screen.getByText('main')).toBeTruthy()
    expect(screen.getByText('↓1')).toBeTruthy()
    expect(screen.getByText('↑2')).toBeTruthy()
    const groups = [...document.querySelectorAll('[data-scm-group]')].map(node => node.getAttribute('data-scm-group'))
    expect(groups).toEqual(['index', 'workingTree'])
    const rows = [...document.querySelectorAll('[data-scm-entry]')].map(node => node.getAttribute('data-scm-entry'))
    expect(rows).toEqual(['renamed', 'modified', 'deleted', 'untracked'])
    expect(screen.getByRole('treeitem', { name: 'gone.txt, Deleted, Changes' })).toBeTruthy()
  })

  it('opens each group\'s comparison from a row, the file from Open File, and collapses a group (AC-11)', async () => {
    const { send, openResource } = mount()
    await send(REPOSITORY)
    const notes = screen.getByRole('treeitem', { name: 'notes.md, Untracked, Changes' })
    fireEvent.click(notes)
    expect(openResource).toHaveBeenLastCalledWith(scmDiffAddress({ sessionId: SESSION, side: 'working-tree', path: 'notes.md' }))
    fireEvent.click(screen.getByRole('treeitem', { name: 'src/new name.ts, Renamed, Staged Changes' }))
    expect(openResource).toHaveBeenLastCalledWith(
      scmDiffAddress({ sessionId: SESSION, side: 'index', path: 'src/new name.ts', origPath: 'src/old.ts' }))
    fireEvent.click(within(notes).getByRole('button', { name: en['row.openFile'] }))
    expect(openResource).toHaveBeenLastCalledWith(`squid-resource://file/session/${SESSION}/notes.md`)
    const gone = screen.getByRole('treeitem', { name: 'gone.txt, Deleted, Changes' })
    expect(within(gone).queryByRole('button', { name: en['row.openFile'] })).toBeNull()
    fireEvent.click(screen.getByRole('treeitem', { name: /^Changes, 3/ }))
    expect(screen.queryByRole('treeitem', { name: 'notes.md, Untracked, Changes' })).toBeNull()
  })

  it('names each state that has no changes to list', async () => {
    const { send } = mount()
    await send({ kind: 'not-a-repository' })
    expect(screen.getByText(en.notRepository)).toBeTruthy()
    await send({ kind: 'git-missing' })
    expect(screen.getByText(en.gitMissing)).toBeTruthy()
    await send({ kind: 'failed', message: 'boom' })
    expect(screen.getByText('Could not read the repository: boom')).toBeTruthy()
    await send({ ...REPOSITORY, groups: { merge: [], index: [], workingTree: [] } })
    expect(screen.getByText(en.clean)).toBeTruthy()
  })

  it('refreshes on demand and needs a workspace', async () => {
    const { refresh } = mount()
    fireEvent.click(screen.getByRole('button', { name: en.refresh }))
    expect(refresh).toHaveBeenCalledWith(SESSION)
    cleanup()
    const none = mount(null)
    expect(screen.getByText(en.noWorkspace)).toBeTruthy()
    expect(none.follow).not.toHaveBeenCalled()
  })
})

describe('Source Control model', () => {
  it('groups, splits and joins paths', () => {
    expect(groupsOf(REPOSITORY).map(group => group.id)).toEqual(['index', 'workingTree'])
    expect(groupsOf({ ...REPOSITORY, groups: { merge: [{ path: 'x', status: 'conflicted', conflict: 'UU' }], index: [], workingTree: [] } })
      .map(group => group.id)).toEqual(['merge', 'workingTree'])
    expect(changeCount(REPOSITORY)).toBe(3)
    expect(splitPath('a/b/c.ts')).toEqual({ name: 'c.ts', directory: 'a/b' })
    expect(splitPath('c.ts')).toEqual({ name: 'c.ts', directory: '' })
    expect(absolutePathOf('/work/app/', 'a/b.ts')).toBe('/work/app/a/b.ts')
    expect(absolutePathOf('C:\\work\\app', 'a/b.ts')).toBe('C:\\work\\app\\a\\b.ts')
  })
})
