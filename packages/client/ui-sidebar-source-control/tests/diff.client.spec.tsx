// @vitest-environment jsdom
/** specs/workspace/0006 AC-11: a row's comparison tab draws the Host's comparison with the review tab's FileDiff. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionListState } from '@squidharness/squid-api-session-controller/client'
import type { ScmDiffRequest, ScmDiffResult, ScmSnapshot } from '@squidharness/squid-api-source-control/types'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import { en as deliverablesEn } from '@squidharness/squid-client-ui-deliverables/src/client/locales.ts'
import type { PaneId, SidebarRightTabActions, SidebarRightTabInfo, TabId } from '@squidharness/squid-client-ui-sidebar-right/client'
import type { SessionId } from '@squidharness/squid-session/types'
import { fileAddressFor } from '@squidharness/squid-util-workspace-path'
import { scmDiffDefinition } from '../src/client/definition.tsx'
import { parseScmDiffAddress, scmDiffAddress } from '../src/client/diff-address.ts'
import { DiffBody, type DiffBodyProps } from '../src/client/DiffBody.tsx'
import { en } from '../src/client/locales.ts'
import { fileDiffSlot } from './diff-harness.tsx'

const SESSION = 's-1' as SessionId
const CWD = '/work/repo/app'

const TEXT: ScmDiffResult = {
  kind: 'text', path: 'app/a.ts', display: 'app/a.ts', before: true, after: true, coarse: false,
  hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-alpha', '+omega'] }],
}

afterEach(() => { cleanup() })

function mount(address: string, answer: ScmDiffResult | undefined) {
  const controller = new AbortController()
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
  const diff = vi.fn((_sessionId: SessionId, _request: ScmDiffRequest) => Promise.resolve(answer))
  const openResource = vi.fn<SidebarRightTabActions['openResource']>()
  const info: SidebarRightTabInfo = {
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: 'pane-1' as PaneId },
    tab: {
      id: 'tab-1' as TabId, kind: 'scm-diff', contentId: address, title: 'a.ts', visible: true,
      navigation: { address, params: undefined, revision: 1 },
      signal: controller.signal,
      actions: { bindCommands: vi.fn(() => vi.fn()), openResource, openTab: vi.fn(), close: vi.fn() },
    },
  }
  const sessions = { byId: { [SESSION]: { cwd: CWD } } } as Pick<SessionListState, 'byId'>
  const props: Partial<DiffBodyProps> = {
    useTabInfo: () => info,
    sessionId: SESSION,
    useSessions: (<S,>(select: (state: SessionListState) => S) => select(sessions as SessionListState)),
    follow,
    refresh: vi.fn(() => Promise.resolve(undefined)),
    diff,
    renderSlot: fileDiffSlot(),
    t: makeTranslate(en),
  }
  render(<DiffBody {...props as DiffBodyProps} />)
  const send = async (snapshot: ScmSnapshot) => { await act(async () => { push?.(snapshot); await Promise.resolve() }) }
  return { diff, openResource, send, controller }
}

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })

describe('comparison address', () => {
  it('round-trips the Session, side, path and rename source, and refuses anything else', () => {
    const plain = { sessionId: SESSION, side: 'working-tree' as const, path: 'dir/a b.ts' }
    expect(parseScmDiffAddress(scmDiffAddress(plain))).toEqual(plain)
    const renamed = { sessionId: SESSION, side: 'index' as const, path: 'new/x.ts', origPath: 'old/x.ts' }
    expect(parseScmDiffAddress(scmDiffAddress(renamed))).toEqual(renamed)
    for (const address of [
      'squid-resource://file/session/s-1/a.ts', 'squid-resource://scm-diff/session/s-1/sideways/a.ts',
      'squid-resource://scm-diff/session/s-1/index', 'squid-resource://scm-diff/session/s-1/index/%E0%A4%A',
    ]) expect(parseScmDiffAddress(address)).toBeUndefined()
  })

  it('names the tab as VS Code does: the file, then the side', () => {
    const definition = scmDiffDefinition(makeTranslate(en))
    const title = definition.title
    expect(typeof title === 'function' ? title(scmDiffAddress({ sessionId: SESSION, side: 'index', path: 'src/a.ts' })) : title)
      .toBe('a.ts (Index)')
  })
})

describe('comparison tab (AC-11)', () => {
  it('asks for the row\'s comparison and draws its lines', async () => {
    const address = scmDiffAddress({ sessionId: SESSION, side: 'working-tree', path: 'app/a.ts' })
    const { diff } = mount(address, TEXT)
    await settle()
    expect(diff).toHaveBeenCalledWith(SESSION, { path: 'app/a.ts', side: 'working-tree' })
    expect(document.body.textContent).toContain('omega')
    expect(document.body.textContent).toContain('alpha')
  })

  it('reads again when the status changes, and opens the file under the repository root', async () => {
    const address = scmDiffAddress({ sessionId: SESSION, side: 'working-tree', path: 'app/a.ts' })
    const { diff, openResource, send } = mount(address, TEXT)
    await settle()
    const reads = diff.mock.calls.length
    await send({
      kind: 'repository', root: '/work/repo', head: { kind: 'branch', name: 'main' }, stashCount: 0, truncated: false, trusted: true,
      groups: { merge: [], index: [], workingTree: [{ path: 'app/a.ts', status: 'modified' }] },
    })
    await settle()
    expect(diff.mock.calls.length).toBeGreaterThan(reads)
    fireEvent.click(screen.getByRole('button', { name: en['diff.openFile'] }))
    expect(openResource).toHaveBeenCalledWith(fileAddressFor(SESSION, CWD, '/work/repo/app/a.ts'))
  })

  it('shows the review copy for a binary side and the list\'s line for a missing repository', async () => {
    mount(scmDiffAddress({ sessionId: SESSION, side: 'index', path: 'b.bin' }), { kind: 'binary', path: 'b.bin', display: 'b.bin' })
    await settle()
    expect(screen.getByText(deliverablesEn['diff.binary'])).toBeTruthy()
    cleanup()
    mount(scmDiffAddress({ sessionId: SESSION, side: 'index', path: 'b.bin' }), { kind: 'not-a-repository' })
    await settle()
    expect(screen.getByText(en.notRepository)).toBeTruthy()
    cleanup()
    mount(scmDiffAddress({ sessionId: SESSION, side: 'index', path: 'b.bin' }), undefined)
    await settle()
    expect(screen.getByText(deliverablesEn['diff.error'])).toBeTruthy()
  })

  it('names an address it cannot read', () => {
    mount('squid-resource://scm-diff/session/s-1/sideways/a.ts', TEXT)
    expect(screen.getByText(en['diff.invalid'])).toBeTruthy()
  })
})
