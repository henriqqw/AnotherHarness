// @vitest-environment jsdom
/**
 * specs/workspace/0007 AC-1, AC-2 and part of AC-9: the Graph section lists
 * incoming commits first and marks outgoing ones, reads nothing until opened,
 * pages with Load More, and opens a commit tab whose files open comparisons
 * of the first parent with the commit. Lanes come from parent hashes alone.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ScmCommit, ScmCommitFile } from '@squidharness/squid-api-source-control/types'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import type { PaneId, SidebarRightTabActions, SidebarRightTabInfo, TabId } from '@squidharness/squid-client-ui-sidebar-right/client'
import { CommitBody, type CommitBodyProps } from '../src/client/CommitBody.tsx'
import {
  parseScmCommitAddress, parseScmDiffAddress, scmCommitAddress, scmDiffAddress,
} from '../src/client/diff-address.ts'
import { graphRows } from '../src/client/graph.ts'
import { en } from '../src/client/locales.ts'
import { graphOpen } from '../src/client/view-state.ts'
import { abortMounts, mount, SESSION, settle } from './harness.tsx'

afterEach(() => {
  cleanup()
  abortMounts()
  graphOpen.set(false)
})

function hash(seed: string): string {
  return seed.repeat(40).slice(0, 40)
}

function commitOf(id: string, parents: string[], subject = id, refs: string[] = []): ScmCommit {
  return { hash: hash(id), parents: parents.map(hash), author: 't', date: '2026-12-17T10:00:00Z', subject, refs }
}

describe('lanes', () => {
  it('keeps a straight history in one lane', () => {
    const rows = graphRows([commitOf('c', ['b']), commitOf('b', ['a']), commitOf('a', [])])
    expect(rows.map(row => row.lane)).toEqual([0, 0, 0])
    expect(rows.at(-1)?.below).toEqual([])
  })

  it('opens a lane for a merge\'s second parent and closes it where the branches meet', () => {
    // d merges b into c; b and c both come from a.
    const rows = graphRows([commitOf('d', ['c', 'b']), commitOf('c', ['a']), commitOf('b', ['a']), commitOf('a', [])])
    expect(rows.map(row => row.lane)).toEqual([0, 0, 1, 0])
    expect(rows[0]?.out).toEqual([0, 1])
    // b's line joins the lane already waiting for a, so a has two children converging.
    expect(rows[2]?.out).toEqual([0])
    expect(rows[3]?.into).toEqual([0])
  })
})

describe('addresses', () => {
  it('round-trips a commit comparison and a commit tab, and refuses an abbreviated commit', () => {
    const coordinates = { sessionId: SESSION, side: 'commit' as const, commit: hash('a'), path: 'src/b.ts', origPath: 'src/a.ts' }
    expect(parseScmDiffAddress(scmDiffAddress(coordinates))).toEqual(coordinates)
    expect(parseScmCommitAddress(scmCommitAddress({ sessionId: SESSION, commit: hash('a') }))).toEqual({ sessionId: SESSION, commit: hash('a') })
    expect(parseScmCommitAddress(scmCommitAddress({ sessionId: SESSION, commit: 'abc1234' }))).toBeUndefined()
  })
})

describe('Graph section (AC-1)', () => {
  const page = {
    commits: [
      commitOf('i', ['m'], 'theirs', ['origin/main']), commitOf('o', ['m'], 'mine', ['main']), commitOf('m', [], 'init'),
    ],
    incoming: [hash('i')],
    outgoing: [hash('o')],
    more: true,
  }

  it('reads nothing while closed, then lists incoming first and marks outgoing commits', async () => {
    const { historyReads } = mount({ history: () => page })
    await settle()
    expect(historyReads).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: en['graph.title'] }))
    await settle()
    expect(historyReads).toEqual([0])
    const incoming = screen.getByRole('list', { name: 'Incoming (1)' })
    expect(within(incoming).getAllByRole('button').map(button => button.getAttribute('data-scm-commit'))).toEqual([hash('i')])
    const history = screen.getByRole('list', { name: en['graph.title'] })
    const rows = within(history).getAllByRole('button')
    expect(rows.map(button => button.getAttribute('data-scm-commit'))).toEqual([hash('o'), hash('m')])
    expect(rows[0]?.getAttribute('aria-label')).toContain(en['graph.outgoingMark'])
    expect(rows[0]?.textContent).toContain('main')
  })

  it('pages with Load More and opens a commit tab', async () => {
    const { historyReads, openResource } = mount({
      history: skip => skip === 0 ? page : { commits: [commitOf('z', [], 'older')], incoming: [hash('i')], outgoing: [], more: false },
    })
    await settle()
    fireEvent.click(screen.getByRole('button', { name: en['graph.title'] }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: en['graph.more'] }))
    await settle()
    expect(historyReads).toEqual([0, 3])
    expect(screen.queryByRole('button', { name: en['graph.more'] })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^older,/ }))
    expect(openResource).toHaveBeenCalledWith(scmCommitAddress({ sessionId: SESSION, commit: hash('z') }))
  })
})

describe('commit tab (AC-2)', () => {
  it('lists the commit\'s files and opens a first-parent comparison for each', async () => {
    const files: ScmCommitFile[] = [{ path: 'src/b.ts', origPath: 'src/a.ts', status: 'renamed' }, { path: 'c.ts', status: 'added' }]
    const openResource = vi.fn<SidebarRightTabActions['openResource']>()
    const commitChanges = vi.fn(() => Promise.resolve(files))
    const info: SidebarRightTabInfo = {
      sidebar: { expanded: true, fullscreen: false },
      panel: { id: 'pane-1' as PaneId },
      tab: {
        id: 'tab-commit' as TabId, kind: 'scm-commit', contentId: 'scm-commit', title: 'Commit', visible: true,
        navigation: { address: scmCommitAddress({ sessionId: SESSION, commit: hash('a') }), params: undefined, revision: 1 },
        signal: new AbortController().signal,
        actions: { bindCommands: vi.fn(() => vi.fn()), openResource, openTab: vi.fn(), close: vi.fn() },
      },
    }
    const props: Partial<CommitBodyProps> = { useTabInfo: () => info, commitChanges, t: makeTranslate(en) }
    render(<CommitBody {...props as CommitBodyProps} />)
    await settle()
    expect(commitChanges).toHaveBeenCalledWith(SESSION, hash('a'))
    fireEvent.click(screen.getByRole('button', { name: 'src/b.ts, Renamed' }))
    expect(openResource).toHaveBeenCalledWith(scmDiffAddress({
      sessionId: SESSION, side: 'commit', commit: hash('a'), path: 'src/b.ts', origPath: 'src/a.ts',
    }))
    expect(screen.getByRole('button', { name: 'c.ts, Added' })).toBeTruthy()
  })
})
