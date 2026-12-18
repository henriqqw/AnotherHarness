// @vitest-environment jsdom
/**
 * specs/workspace/0006 AC-14: every visible string and accessible name comes
 * from the locale dictionaries, the rows are a keyboard-operable tree, the
 * list/tree toggle regroups them under folders, and Ctrl/Cmd+Shift+G opens
 * the tab. specs/workspace/0007 AC-9: the same holds for the Graph, the
 * generated message's button, and a comparison's block, line and conflict
 * actions, each of which is a native button reachable with Tab.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ScmConflictRegion, ScmDiffHunk } from '@squidharness/squid-api-source-control/types'
import { en as deliverablesEn } from '@squidharness/squid-client-ui-deliverables/src/client/locales.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionListState } from '@squidharness/squid-api-session-controller/client'
import type { ScmRepositorySnapshot, ScmSnapshot } from '@squidharness/squid-api-source-control/types'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import type {
  PaneId, SidebarRightTabActions, SidebarRightTabInfo, SidebarRightTarget, TabId,
} from '@squidharness/squid-client-ui-sidebar-right/client'
import type { ShortcutContext } from '@squidharness/squid-client-shortcuts/client'
import type { SessionId } from '@squidharness/squid-session/types'
import { SOURCE_CONTROL_KIND, sourceControlShortcut } from '../src/client/definition.tsx'
import { scmDiffAddress } from '../src/client/diff-address.ts'
import { en, zh } from '../src/client/locales.ts'
import { rowsOf, treeMove, treeOf } from '../src/client/model.ts'
import { SourceControlBody, type SourceControlBodyProps } from '../src/client/SourceControlBody.tsx'
import { SourceControlTitle, type SourceControlTitleProps } from '../src/client/SourceControlTitle.tsx'
import { chipCountOf, graphOpen, viewMode } from '../src/client/view-state.ts'
import { mountDiff } from './diff-harness.tsx'
import { mount as mountBody, settle as settleAll } from './harness.tsx'

const SESSION = 's-a11y' as SessionId
const ROOT = '/work/app'

const REPOSITORY: ScmRepositorySnapshot = {
  kind: 'repository',
  trusted: true,
  root: ROOT,
  head: { kind: 'branch', name: 'main' },
  stashCount: 0,
  truncated: false,
  groups: {
    merge: [],
    index: [{ path: 'src/lib/a.ts', status: 'modified' }],
    workingTree: [
      { path: 'src/lib/b.ts', status: 'modified' },
      { path: 'src/c.ts', status: 'untracked' },
      { path: 'README.md', status: 'modified' },
    ],
  },
}

/** Every key rendered as a marker, so text that does not come from a dictionary stands out. */
const MARKED = Object.fromEntries(Object.keys(en).map(key => [key, `«${key}»`]))

const controllers: AbortController[] = []
afterEach(() => {
  cleanup()
  viewMode.set('list')
  for (const controller of controllers.splice(0)) controller.abort()
})

function mount(t = makeTranslate(en)) {
  const controller = new AbortController()
  controllers.push(controller)
  const openResource = vi.fn<SidebarRightTabActions['openResource']>()
  const sessions = { byId: { [SESSION]: { cwd: ROOT } } } as Pick<SessionListState, 'byId'>
  const info: SidebarRightTabInfo = {
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: 'pane-1' as PaneId },
    tab: {
      id: 'tab-a11y' as TabId, kind: 'source-control', contentId: 'source-control', title: en['type.label'], visible: true,
      navigation: { address: 'source-control', params: undefined, revision: 1 },
      signal: controller.signal,
      actions: { bindCommands: vi.fn(() => vi.fn()), openResource, openTab: vi.fn(), close: vi.fn() },
    },
  }
  const follow = vi.fn((_sessionId: SessionId, _signal: AbortSignal): AsyncIterable<ScmSnapshot> => ({
    async *[Symbol.asyncIterator]() { yield REPOSITORY },
  }))
  const props: Partial<SourceControlBodyProps> = {
    useTabInfo: () => info,
    sessionId: SESSION,
    useSessions: (<S,>(select: (state: SessionListState) => S) => select(sessions as SessionListState)),
    follow,
    refresh: vi.fn(() => Promise.resolve(undefined)),
    diff: vi.fn(() => Promise.resolve(undefined)),
    messageModel: vi.fn(() => Promise.resolve({ kind: 'ready' as const, provider: 'fixture', model: 'fixture-model' })),
    generateMessage: vi.fn(() => ({ async *[Symbol.asyncIterator]() { /* nothing is generated here */ } })),
    t,
  }
  render(<SourceControlBody {...props as SourceControlBodyProps} />)
  return { openResource, info }
}

/** Let the follow's first snapshot land. */
async function settle(): Promise<void> {
  await act(async () => { await Promise.resolve() })
}

function focused(): string | null {
  return document.activeElement?.getAttribute('data-scm-key') ?? null
}

function press(key: string, init: KeyboardEventInit = {}): void {
  const target = document.activeElement
  if (target === null) throw new Error('nothing focused')
  fireEvent.keyDown(target, { key, ...init })
}

describe('locale-owned copy (AC-14)', () => {
  it('has the same keys in both dictionaries', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })

  it('draws no text and no accessible name outside the dictionaries, the repository data and the status letters', async () => {
    mount(makeTranslate(MARKED))
    await settle()
    const data = new Set(['main', 'a.ts', 'b.ts', 'c.ts', 'README.md', 'src/lib', 'src', 'M', 'U', '1', '3'])
    const isAllowed = (text: string): boolean => {
      const rest = text.replace(/«[^»]+»/g, '').trim()
      return rest === '' || data.has(rest)
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const texts: string[] = []
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? ''
      if (text !== '') texts.push(text)
    }
    expect(texts.filter(text => !isAllowed(text))).toEqual([])
    const names = [...document.querySelectorAll('[aria-label],[title]')]
      .flatMap(node => [node.getAttribute('aria-label'), node.getAttribute('title')])
      .filter((name): name is string => name !== null && name !== '')
    // Accessible names are dictionary templates filled with data, so each one carries a marker.
    expect(names.filter(name => !name.includes('«') && !data.has(name) && !name.includes('/'))).toEqual([])
  })
})

describe('keyboard tree (AC-14)', () => {
  it('walks, collapses, expands and opens rows from the keyboard', async () => {
    const { openResource } = mount()
    await settle()
    const tree = screen.getByRole('tree', { name: en['tree.label'] })
    const items = screen.getAllByRole('treeitem')
    expect(items.filter(item => item.tabIndex === 0)).toHaveLength(1)
    expect(tree.querySelectorAll('[aria-level="1"]')).toHaveLength(2)
    items[0]?.focus()
    expect(focused()).toBe('group:index')
    press('ArrowDown')
    expect(focused()).toBe('file:index:src/lib/a.ts')
    press('Enter')
    expect(openResource).toHaveBeenLastCalledWith(scmDiffAddress({ sessionId: SESSION, side: 'index', path: 'src/lib/a.ts' }))
    press('ArrowLeft')
    expect(focused()).toBe('group:index')
    press('ArrowLeft')
    expect(screen.getByRole('treeitem', { name: /^Staged Changes/ }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('treeitem', { name: 'src/lib/a.ts, Modified, Staged Changes' })).toBeNull()
    press('ArrowRight')
    expect(screen.getByRole('treeitem', { name: /^Staged Changes/ }).getAttribute('aria-expanded')).toBe('true')
    press('End')
    expect(focused()).toBe('file:workingTree:README.md')
    press('Home')
    expect(focused()).toBe('group:index')
  })

  it('opens the row menu from the keyboard and gives focus back on Escape', async () => {
    mount()
    await settle()
    screen.getByRole('treeitem', { name: 'README.md, Modified, Changes' }).focus()
    press('F10', { shiftKey: true })
    const menu = screen.getByRole('menu')
    const labels = [...menu.querySelectorAll('[role="menuitem"]')].map(item => item.textContent)
    expect(labels).toEqual([en['row.openChanges'], en['row.openFile'], en['action.discard'], en['action.stage'], en['row.copyPath']])
    expect(document.activeElement?.textContent).toBe(en['row.openChanges'])
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(document.activeElement?.textContent).toBe(en['row.openFile'])
    fireEvent.keyDown(menu, { key: 'Escape' })
    await settle()
    expect(screen.queryByRole('menu')).toBeNull()
    expect(focused()).toBe('file:workingTree:README.md')
  })
})

describe('list and tree (AC-14)', () => {
  it('regroups rows under compacted folders and climbs to the folder with Left', async () => {
    mount()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: en['view.tree'] }))
    expect(viewMode.get()).toBe('tree')
    const [folder] = screen.getAllByRole('treeitem', { name: 'Folder src/lib, 1 changes' })
    if (folder === undefined) throw new Error('no folder row')
    expect(folder.getAttribute('aria-level')).toBe('2')
    expect(folder.textContent).toContain('src/lib')
    const file = screen.getByRole('treeitem', { name: 'src/lib/a.ts, Modified, Staged Changes' })
    expect(file.getAttribute('aria-level')).toBe('3')
    file.focus()
    press('ArrowLeft')
    expect(focused()).toBe('folder:index:src/lib')
    press('ArrowLeft')
    expect(screen.queryByRole('treeitem', { name: 'src/lib/a.ts, Modified, Staged Changes' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en['view.list'] }))
    expect(screen.queryByRole('treeitem', { name: /^Folder/ })).toBeNull()
  })

  it('builds the folder tree and moves through rows as the model says', () => {
    const tree = treeOf(REPOSITORY.groups.workingTree)
    expect(tree.map(node => node.kind === 'folder' ? `${node.name}/` : node.entry.path)).toEqual(['src/', 'README.md'])
    const [src] = tree
    expect(src?.kind === 'folder' ? src.children.map(node => node.kind === 'folder' ? node.name : node.entry.path) : []).toEqual(['lib', 'src/c.ts'])
    const rows = rowsOf(REPOSITORY, 'tree', new Set(['folder:workingTree:src']))
    expect(rows.map(row => row.key)).toEqual([
      'group:index', 'folder:index:src/lib', 'file:index:src/lib/a.ts', 'group:workingTree', 'folder:workingTree:src', 'file:workingTree:README.md',
    ])
    expect(treeMove(rows, 'folder:workingTree:src', 'ArrowRight')).toEqual({ kind: 'toggle', key: 'folder:workingTree:src' })
    expect(treeMove(rows, 'group:index', 'ArrowLeft')).toEqual({ kind: 'toggle', key: 'group:index' })
    expect(treeMove(rowsOf(REPOSITORY, 'tree', new Set(['group:index'])), 'group:index', 'ArrowLeft')).toEqual({ kind: 'none' })
    expect(treeMove(rows, 'file:index:src/lib/a.ts', 'ArrowRight')).toEqual({ kind: 'none' })
    expect(treeMove([], undefined, 'ArrowDown')).toEqual({ kind: 'none' })
  })
})

describe('chip and command (AC-14)', () => {
  it('shows the change count on the chip', async () => {
    const { info } = mount()
    await settle()
    expect(chipCountOf(info.tab.id).get()).toBe(4)
    const props: Partial<SourceControlTitleProps> = { useTabInfo: () => info, t: makeTranslate(en) }
    const { container } = render(<SourceControlTitle {...props as SourceControlTitleProps} />)
    expect(container.textContent).toBe('Source Control · 4')
  })

  it('binds Ctrl/Cmd+Shift+G and opens the tab in the target Session', () => {
    const target: SidebarRightTarget = {
      sessionId: SESSION, paneId: 'pane-1' as PaneId, host: 'dock', tabId: undefined, occurrence: undefined, navigationRevision: undefined,
    }
    const sidebar = { commandTarget: vi.fn((): SidebarRightTarget | undefined => target), openTabFromTarget: vi.fn() }
    const context: ShortcutContext = { region: 'page', modal: null, target: null }
    const command = sourceControlShortcut(makeTranslate(en), sidebar)
    for (const platform of ['desktop:macos', 'desktop:windows', 'desktop:linux'] as const) {
      expect(command.defaults[platform]).toEqual({ code: 'KeyG', modifiers: ['primary', 'shift'] })
    }
    const resolved = command.resolve(context)
    expect(resolved.status).toBe('handled')
    if (resolved.status === 'handled') resolved.run()
    expect(sidebar.openTabFromTarget).toHaveBeenCalledWith(SOURCE_CONTROL_KIND, target)
    sidebar.commandTarget.mockReturnValue(undefined)
    expect(command.resolve(context)).toEqual({ status: 'blocked', reason: en['shortcut.noSession'] })
  })
})

/** Text nodes and accessible names drawn on the page. */
function drawn(): { texts: string[]; names: string[] } {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const texts: string[] = []
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? ''
    if (text !== '') texts.push(text)
  }
  const names = [...document.querySelectorAll('[aria-label],[title]')]
    .flatMap(node => [node.getAttribute('aria-label'), node.getAttribute('title')])
    .filter((name): name is string => name !== null && name !== '')
  return { texts, names }
}

/** Every deliverables key rendered as a marker too, for the comparison's own chrome. */
const DIFF_MARKED = Object.fromEntries(Object.keys(deliverablesEn).map(key => [key, `«${key}»`]))

describe('locale-owned copy and keyboard reach of the follow-up actions (spec 0007 AC-9)', () => {
  afterEach(() => { graphOpen.set(false) })

  it('draws the Graph and the Generate button from the dictionaries', async () => {
    graphOpen.set(true)
    const commit = { hash: 'a'.repeat(40), parents: [], author: 'ana', date: '2026-12-17T10:00:00Z', subject: 'init', refs: ['main'] }
    mountBody({ t: makeTranslate(MARKED), history: () => ({ commits: [commit], incoming: [], outgoing: [], more: false }) })
    await settleAll()
    const { texts, names } = drawn()
    const data = new Set(['main', 'a.ts', 'b.ts', 'notes.txt', 'src', 'M', 'U', '1', '2', 'init', 'ana'])
    const strange = texts.filter(text => text.replace(/«[^»]+»/g, '').trim() !== '' && !data.has(text.replace(/«[^»]+»/g, '').trim()))
    // The author line ends in a relative date from Intl.RelativeTimeFormat, in the browser's language, not a dictionary;
    // the sync counts are numbers behind arrows.
    expect(strange.filter(text => !text.startsWith('ana · ') && !/^[↓↑]\d+$/.test(text))).toEqual([])
    expect(names.filter(name => !name.includes('«') && !data.has(name) && !name.includes('/'))).toEqual([])
    const generate = document.querySelector<HTMLButtonElement>('[data-scm-generate]')
    expect(generate?.tagName).toBe('BUTTON')
    expect(generate?.getAttribute('aria-label')).toBe('«message.generate»')
  })

  it('draws block, line and conflict actions from the dictionaries, all as buttons in the Tab order', async () => {
    const hunk: ScmDiffHunk = { oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [' a', '-b', '+B'] }
    const region: ScmConflictRegion = { start: 3, end: 7, currentLabel: 'HEAD', incomingLabel: 'feature', current: ['ours'], incoming: ['theirs'] }
    mountDiff({
      side: 'merge', path: 'src/m.ts', t: makeTranslate(MARKED), diffT: makeTranslate(DIFF_MARKED),
      snapshot: { ...REPOSITORY, groups: { ...REPOSITORY.groups, merge: [{ path: 'src/m.ts', status: 'conflicted', conflict: 'UU' }] } },
      answer: { kind: 'text', path: 'src/m.ts', display: 'src/m.ts', before: true, after: true, coarse: false, hunks: [hunk] },
      conflictReads: [{ kind: 'conflicts', regions: [region] }],
    })
    await settleAll()
    const { texts, names } = drawn()
    const data = new Set(['a', 'b', 'B', 'ours', 'theirs', 'HEAD', 'feature', 'src/', 'src/m.ts', 'm.ts', '+', '-'])
    const rest = (text: string) => text.replace(/«[^»]+»/g, '').replace(/[()–,:\s]/g, ' ').trim()
    // Hunk headers (`@@ -1,2 +1,2 @@`) and line numbers are data too.
    const isData = (word: string): boolean => word === '' || data.has(word) || /^(@@|[-+]?\d+)$/.test(word)
    expect(texts.filter(text => !rest(text).split(/\s+/).every(isData))).toEqual([])
    expect(names.filter(name => !name.includes('«') && !data.has(name))).toEqual([])
    const actions = [...document.querySelectorAll<HTMLElement>('[data-scm-conflict-choice]')]
    expect(actions).toHaveLength(3)
    for (const action of actions) {
      expect(action.tagName).toBe('BUTTON')
      expect(action.tabIndex).toBe(0)
    }
  })

  it('reaches a Changes comparison\'s block and line actions with Tab', async () => {
    const hunk: ScmDiffHunk = { oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [' a', '-b', '+B'] }
    mountDiff({ answer: { kind: 'text', path: 'src/b.ts', display: 'src/b.ts', before: true, after: true, coarse: false, hunks: [hunk] } })
    await settleAll()
    const block = screen.getAllByRole('button').filter(button => button.closest('[data-diff-picked], [class*="hunkActions"], [class*="pickLine"]') !== null)
    expect(block.length).toBeGreaterThan(0)
    for (const button of block) expect(button.tabIndex).toBe(0)
  })
})
