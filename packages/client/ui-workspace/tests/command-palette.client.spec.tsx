// @vitest-environment jsdom
/** Command palette (specs/client/0008): ranking, sources and the overlay. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import type { SessionListState, SessionSummary } from '@squidharness/squid-api-session-controller/client'
import type { WorkspaceId, WorkspaceSnapshot, WorkspaceView } from '@squidharness/squid-api-workspace-controller/client'
import type { ShortcutCatalogEntry, ShortcutCommandId, ShortcutResolution } from '@squidharness/squid-client-shortcuts/client'
import type { SessionId } from '@squidharness/squid-session/types'
import { CommandPalette } from '../src/client/palette/CommandPalette.tsx'
import { fileRows, fuzzyScore, paletteRows, parsePaletteQuery, rankPalette } from '../src/client/palette/rows.ts'
import type { CommandPaletteFiles, CommandPaletteProps } from '../src/client/contract/slots.ts'
import { en } from '../src/client/locales.ts'

const sid = (id: string) => id as SessionId
const summary = (id: string, updatedAt: number, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id: sid(id), displayTitle: `Title ${id}`, running: false, blank: false, updatedAt, retainedBy: {}, ...extra,
})
const listOf = (items: SessionSummary[]): SessionListState => ({
  ids: items.map(item => item.id), byId: Object.fromEntries(items.map(item => [item.id, item])),
  phase: 'ready', projectionsBySession: {},
})
const workspace = (id: string, sessionIds: string[]): WorkspaceView => ({
  workspaceId: id as WorkspaceId, path: `/w/${id}`, title: id, sessionIds: sessionIds.map(sid),
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
})
const command = (id: string, label: string, keys: string[] = []): ShortcutCatalogEntry => ({
  id: id as ShortcutCommandId, label, aliases: [], keys, aria: undefined, binding: null, modified: false, conflicts: [], issue: null,
})
const labels = {
  newSession: 'New session', untitled: 'Untitled',
  openSession: (title: string) => `Open session: ${title}`, newSessionIn: (name: string) => `New session in ${name}`,
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('palette ranking', () => {
  it('parses the > and @ scopes', () => {
    expect(parsePaletteQuery('  >  rename ')).toEqual({ scope: 'commands', text: 'rename' })
    expect(parsePaletteQuery('@src/a')).toEqual({ scope: 'files', text: 'src/a' })
    expect(parsePaletteQuery(' fix bug ')).toEqual({ scope: 'all', text: 'fix bug' })
  })

  it('scores subsequences, favoring starts and runs', () => {
    expect(fuzzyScore('', 'anything')).toBe(0)
    expect(fuzzyScore('xyz', 'abc')).toBeNull()
    expect(fuzzyScore('ren', 'Rename session')!).toBeGreaterThan(fuzzyScore('ren', 'Open recent')!)
    expect(fuzzyScore('ns', 'New Session')!).toBeGreaterThan(fuzzyScore('ns', 'Unsorted')!)
  })

  it('AC-1 filters every source, keeps section order and caps each section', () => {
    const rows = paletteRows({
      list: listOf([summary('a', 3), summary('b', 2), summary('c', 1, { origin: 'subagent' }), summary('d', 4, { blank: true })]),
      workspaces: [workspace('alpha', ['a', 'b'])],
      archivedSessionIds: [sid('b')],
      tabs: [sid('a')],
      catalog: [command('session.rename', 'Rename session', ['Ctrl', 'G']), command('palette.open', 'Command palette')],
    }, labels, '')
    // Tab "a", no Session rows (a is a tab, b archived, c a subagent, d blank), one Workspace and one command.
    expect(rows.map(row => row.key)).toEqual(['tab:a', 'workspace:alpha', 'command:session.rename'])
    const ranked = rankPalette(rows, parsePaletteQuery('ren'))
    expect(ranked.map(row => row.key)).toEqual(['command:session.rename'])
    expect(rankPalette(rows, parsePaletteQuery('>')).map(row => row.section)).toEqual(['commands'])
    const many = fileRows(Array.from({ length: 30 }, (_, index) => `src/file${String(index)}.ts`))
    expect(rankPalette(many, parsePaletteQuery('file'))).toHaveLength(12)
    expect(rankPalette(many, parsePaletteQuery('@file'))).toHaveLength(30)
  })

  it('AC-2 puts a pasted Session id first', () => {
    const rows = paletteRows({
      list: listOf([summary('one', 1), summary('two', 2)]),
      workspaces: [workspace('alpha', ['one', 'two'])], archivedSessionIds: [], tabs: [], catalog: [],
    }, labels, ' one ')
    const ranked = rankPalette(rows, parsePaletteQuery(' one '))
    expect(ranked[0]).toMatchObject({ label: 'Open session: Title one', detail: 'alpha', action: { kind: 'session', id: 'one' } })
  })

  it('labels files by name with their folder', () => {
    expect(fileRows(['src/client/index.ts', 'README.md'])).toMatchObject([
      { label: 'index.ts', detail: 'src/client', action: { kind: 'file', path: 'src/client/index.ts' } },
      { label: 'README.md', detail: undefined },
    ])
  })
})

function palette(options: {
  sessions?: SessionSummary[]
  catalog?: ShortcutCatalogEntry[]
  files?: CommandPaletteFiles | null
  resolution?: ShortcutResolution
} = {}) {
  const list = listOf(options.sessions ?? [summary('main', 5, { retainedBy: { mainView: 1 } }), summary('other', 4)])
  const workspaces = { items: [workspace('alpha', list.ids.map(String))], archivedSessionIds: [] } as unknown as WorkspaceSnapshot
  const hook = <T,>(value: T) => (selector: (state: T) => unknown) => selector(value)
  const actions = {
    close: vi.fn(),
    openSession: vi.fn(),
    startSessionIn: vi.fn(),
    resolveCommand: vi.fn((): ShortcutResolution => options.resolution ?? { status: 'pass' }),
  }
  const props = {
    ...actions,
    usePalette: hook({ open: true }),
    useTabs: hook({ ids: [], pinned: [], closed: [] }),
    useShortcuts: hook(options.catalog ?? []),
    useFiles: hook(options.files ?? null),
    useSessions: hook(list),
    useWorkspaces: hook(workspaces),
    usePanelInfo: hook({ activePanelId: null }),
    t: makeTranslate(en),
  } as unknown as CommandPaletteProps
  return { view: render(<CommandPalette {...props} />), actions }
}

describe('CommandPalette', () => {
  it('AC-5 is a modal combobox over a listbox; arrows move the highlight', () => {
    palette()
    const dialog = screen.getByRole('dialog', { name: 'Command palette' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.getAttribute('data-shortcut-modal')).toBe('palette')
    const input = within(dialog).getByRole('combobox')
    const options = within(dialog).getAllByRole('option')
    expect(options[0]!.getAttribute('aria-selected')).toBe('true')
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0]!.id)
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(input.getAttribute('aria-activedescendant')).toBe(options[1]!.id)
    expect(within(dialog).getByRole('group', { name: 'Sessions' })).toBeTruthy()
  })

  it('AC-1 opens the picked Session after closing', async () => {
    vi.useFakeTimers()
    const { actions } = palette()
    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: 'other' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(actions.close).toHaveBeenCalledOnce()
    expect(actions.openSession).not.toHaveBeenCalled()
    await act(async () => { await vi.runAllTimersAsync() })
    expect(actions.openSession).toHaveBeenCalledWith('other')
  })

  it('AC-3 shows command shortcuts, keeps the palette open with the reason when blocked, and runs after closing', async () => {
    const run = vi.fn()
    const blocked = palette({
      catalog: [command('session.rename', 'Rename session', ['Ctrl', 'Alt', 'G'])],
      resolution: { status: 'blocked', reason: 'Select a session first' },
    })
    const row = screen.getByRole('option', { name: /Rename session/ })
    expect(within(row).getAllByText(/Ctrl|Alt|G/).map(key => key.textContent)).toEqual(['Ctrl', 'Alt', 'G'])
    fireEvent.click(row)
    expect(blocked.actions.resolveCommand).toHaveBeenCalledWith('session.rename', expect.anything())
    expect(screen.getByRole('status').textContent).toBe('Select a session first')
    expect(blocked.actions.close).not.toHaveBeenCalled()
    cleanup()

    vi.useFakeTimers()
    const handled = palette({ catalog: [command('session.rename', 'Rename session')], resolution: { status: 'handled', run } })
    fireEvent.click(screen.getByRole('option', { name: /Rename session/ }))
    expect(handled.actions.close).toHaveBeenCalledOnce()
    expect(run).not.toHaveBeenCalled()
    await act(async () => { await vi.runAllTimersAsync() })
    expect(run).toHaveBeenCalledOnce()
  })

  it('AC-4 lists the current Session Workspace files after two characters and opens the pick', async () => {
    const list = vi.fn(async () => ['src/palette.ts'])
    const open = vi.fn()
    palette({ files: { list, open } })
    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: '@p' } })
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(list).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '@pal' } })
    await waitFor(() => { expect(screen.getByRole('option', { name: /palette\.ts/ })).toBeTruthy() })
    expect(list).toHaveBeenCalledWith('main', 'pal', expect.any(AbortSignal))
    expect(screen.queryByRole('group', { name: 'Sessions' })).toBeNull()
    fireEvent.click(screen.getByRole('option', { name: /palette\.ts/ }))
    await waitFor(() => { expect(open).toHaveBeenCalledWith('main', 'src/palette.ts') })
  })

  it('shows an empty state', () => {
    palette()
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzzzqqq' } })
    expect(screen.getByText('No matches')).toBeTruthy()
  })
})
