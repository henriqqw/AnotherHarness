// @vitest-environment jsdom
/** Workspace sidebar refresh (specs/workspace/0003): date view, Workspace glyphs, colors and pins. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { WorkspaceId, WorkspaceView } from '@squidharness/squid-api-workspace-controller/client'
import type { SessionId } from '@squidharness/squid-session/types'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import { en as commonEn } from '@squidharness/squid-client-locale/src/locales/en.ts'
import {
  bucketByDate, deriveGroups, pinnedFirst, workspaceInitial, type GroupNode, type SessionNode,
} from '../src/client/tree.ts'
import { createWorkspaceViewStore } from '../src/client/stores.ts'
import { ProjectRowItem } from '../src/client/rows/Rows.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const DAY = 24 * 60 * 60 * 1000
// Local noon, so day arithmetic never crosses midnight by accident.
const now = new Date(2026, 11, 15, 12, 0, 0).getTime()
const node = (id: string, updatedAt: number, extra: Partial<SessionNode> = {}): SessionNode => ({
  id: id as SessionId, title: id, blank: false, running: false, runningSubagentCount: 0,
  completed: false, pinned: false, archived: false, updatedAt, ...extra,
})

describe('date buckets', () => {
  it('AC-1 splits rows by local calendar day, pinned first, newest first inside a bucket', () => {
    const rows = [
      node('old', now - 30 * DAY),
      node('week', now - 3 * DAY),
      node('yesterday', now - DAY),
      node('morning', now - 2 * 60 * 60 * 1000),
      node('noon', now),
      node('pinned', now - 90 * DAY, { pinned: true }),
      node('blank', 0, { blank: true }),
    ]
    expect(bucketByDate(rows, now).map(({ bucket, rows: members }) => [bucket, members.map(row => row.id)])).toEqual([
      ['pinned', ['pinned']],
      ['today', ['noon', 'blank', 'morning']],
      ['yesterday', ['yesterday']],
      ['week', ['week']],
      ['older', ['old']],
    ])
  })

  it('AC-1 treats the last second before midnight as yesterday and omits empty buckets', () => {
    const midnight = new Date(2026, 11, 15).getTime()
    expect(bucketByDate([node('late', midnight - 1000)], now)).toEqual([{ bucket: 'yesterday', rows: [node('late', midnight - 1000)] }])
    expect(bucketByDate([], now)).toEqual([])
  })
})

describe('Workspace glyphs, colors and pins', () => {
  it('AC-2 derives the glyph from the last path segment and falls back to a dot', () => {
    expect(workspaceInitial('dotfiles')).toBe('D')
    expect(workspaceInitial('/srv/9lives')).toBe('9')
    expect(workspaceInitial('C:\\work\\-api')).toBe('A')
    expect(workspaceInitial('---')).toBe('·')
  })

  it('AC-3 keeps pinned Workspaces first in pin order and the rest in Host order', () => {
    const items = ['a', 'b', 'c', 'd'].map(id => ({ workspaceId: id as WorkspaceId }))
    expect(pinnedFirst(items, ['c', 'gone', 'a']).map(item => item.workspaceId)).toEqual(['c', 'a', 'b', 'd'])
    expect(pinnedFirst(items, []).map(item => item.workspaceId)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('AC-3 AC-4 stores colors and pins per Workspace and prunes removed Workspaces', () => {
    const store = createWorkspaceViewStore().create()
    store.actions.setWorkspaceColor('a', 'green')
    store.actions.setWorkspaceColor('b', 'red')
    store.actions.setWorkspaceColor('b', null)
    store.actions.setWorkspacePinned('a', true)
    store.actions.setWorkspacePinned('b', true)
    store.actions.setWorkspacePinned('a', false)
    expect(store.getSnapshot()).toMatchObject({ workspaceColors: { a: 'green' }, pinnedWorkspaces: ['b'] })
    store.actions.setWorkspacePinned('a', true)
    store.actions.retainAccountKeys(['a'])
    expect(store.getSnapshot()).toMatchObject({ workspaceColors: { a: 'green' }, pinnedWorkspaces: ['a'] })
  })

  it('AC-5 paints attention and failure as glyphs and keeps the glyph initial out of text', () => {
    const dot = readFileSync(resolve(import.meta.dirname, '../../ui-primitives/src/StateDot.module.css'), 'utf8')
    expect(dot).toMatch(/\.dot::before \{\s*content: attr\(data-glyph\);/)
    const glyphs = readFileSync(resolve(import.meta.dirname, '../../ui-primitives/src/StateDot.tsx'), 'utf8')
    expect(glyphs).toContain("warning: '!', error: '×'")
    const rows = readFileSync(resolve(import.meta.dirname, '../src/client/rows/Rows.module.css'), 'utf8')
    expect(rows).toMatch(/\.marker::before \{\s*content: attr\(data-initial\);/)
  })
})

describe('Workspace git branch chip (specs/workspace/0005)', () => {
  const tEn = makeTranslate(en, commonEn) as never
  const view = (id: string, git?: WorkspaceView['git']): WorkspaceView => ({
    workspaceId: id as WorkspaceId, path: `/projects/${id}`, title: id, sessionIds: [],
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    ...(git === undefined ? {} : { git }),
  })
  const group = (git?: GroupNode['git']): GroupNode => ({
    key: 'alpha', workspaceId: 'alpha' as WorkspaceId, cwd: '/projects/alpha', createdAt: 0, label: 'alpha',
    sessionCount: 0, expanded: false, containsCurrent: false, sessions: [],
    ...(git === undefined ? {} : { git }),
  })

  it('AC-7 carries the Host git state into the Workspace group', () => {
    const list = { ids: [], byId: {}, phase: 'ready' as const, projectionsBySession: {} }
    const rows = { pinnedSessionIds: [], archivedSessionIds: [], archivedFilter: 'default' as const }
    const groups = deriveGroups(list, [view('alpha', { kind: 'branch', name: 'main' }), view('plain')], rows, new Map(), { expandedGroups: [] })
    expect(groups.map(item => item.git)).toEqual([{ kind: 'branch', name: 'main' }, undefined])
  })

  it('AC-7 shows the branch as chip text after the name, with the mark painted', () => {
    render(<ProjectRowItem group={group({ kind: 'branch', name: 'main' })} onToggle={vi.fn()} onCreate={vi.fn()} t={tEn} />)
    const chip = screen.getByText('main')
    expect(chip.getAttribute('data-git')).toBe('branch')
    expect(chip.textContent).toBe('main')
    expect(screen.getByRole('treeitem', { name: 'alpha, branch main' })).toBeTruthy()
    const rowsCss = readFileSync(resolve(import.meta.dirname, '../src/client/rows/Rows.module.css'), 'utf8')
    expect(rowsCss).toMatch(/\.gitChip::before \{\s*content: '⎇ ';/)
    expect(rowsCss).toMatch(/\.gitChip \{[^}]*font-family: var\(--ds-font-family-code\);[^}]*color: var\(--dsw-alias-label-tertiary\);/)
  })

  it('AC-7 shows a detached commit and nothing outside git', () => {
    const { unmount } = render(<ProjectRowItem group={group({ kind: 'detached', commit: '3f2a9c1' })} onToggle={vi.fn()} onCreate={vi.fn()} t={tEn} />)
    expect(screen.getByText('3f2a9c1').getAttribute('data-git')).toBe('detached')
    expect(screen.getByRole('treeitem', { name: 'alpha, detached at 3f2a9c1' })).toBeTruthy()
    unmount()
    const { container } = render(<ProjectRowItem group={group()} onToggle={vi.fn()} onCreate={vi.fn()} t={tEn} />)
    expect(container.querySelector('[data-git]')).toBeNull()
  })
})
