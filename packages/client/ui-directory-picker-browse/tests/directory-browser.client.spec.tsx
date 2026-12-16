// @vitest-environment jsdom
/** The explorer-style directory dialog (spec workspace/0002, AC-9 – AC-17). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { DirectoryEntry, DirectoryListing, DirectoryPlaces } from '@squidharness/squid-api-remotes/client'
import type { DirectoryBrowserProps } from '../src/client/DirectoryBrowser.tsx'
import { DirectoryBrowser, parentPath, visibleEntries } from '../src/client/DirectoryBrowser.tsx'
import { FolderGlyph, folderTone, PlaceGlyph } from '../src/client/icons.tsx'

afterEach(cleanup)
// jsdom has no scrollIntoView; the list calls it on the selected row.
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn() })

const HOME = '/home/u'

/** A fake POSIX tree: folder path → child names (a leading dot marks hidden). */
const TREE: Record<string, readonly string[]> = {
  '/': ['home', 'mnt'],
  '/home': ['u'],
  [HOME]: ['.config', 'Documents', 'projects'],
  [`${HOME}/.config`]: [],
  [`${HOME}/Documents`]: ['harness'],
  [`${HOME}/Documents/harness`]: [],
  [`${HOME}/projects`]: ['alpha', 'Beta', 'gamma-alpha'],
  [`${HOME}/projects/alpha`]: [],
  [`${HOME}/projects/Beta`]: [],
  [`${HOME}/projects/gamma-alpha`]: [],
  '/mnt': ['c'],
  '/mnt/c': [],
}

function join(parent: string, name: string): string {
  return parent === '/' ? `/${name}` : `${parent}/${name}`
}

function crumbsOf(path: string): DirectoryEntry[] {
  const crumbs: DirectoryEntry[] = [{ name: '/', path: '/', hidden: false }]
  let at = '/'
  for (const part of path.split('/').filter(Boolean)) {
    at = join(at, part)
    crumbs.push({ name: part, path: at, hidden: part.startsWith('.') })
  }
  return crumbs
}

function listingOf(path: string): DirectoryListing {
  const children = TREE[path]
  if (children === undefined) throw new Error(`cannot list ${path}`)
  return {
    path,
    home: HOME,
    crumbs: crumbsOf(path),
    entries: children.map(name => ({ name, path: join(path, name), hidden: name.startsWith('.') })),
    truncated: false,
  }
}

/** A Host-shaped unreachable failure. */
function unreachable(path: string, reason: string): Error & { rpcError: object } {
  return Object.assign(new Error('raw host text'), {
    rpcError: { code: 'directory-picker/unreachable', message: 'raw host text', details: { path, reason } },
  })
}

const PLACES: DirectoryPlaces = {
  host: 'wsl',
  places: [
    { kind: 'home', name: '', path: HOME, status: 'ready' },
    { kind: 'documents', name: '', path: `${HOME}/Documents`, status: 'ready' },
    { kind: 'drive', name: 'C:', path: '/mnt/c', status: 'unavailable' },
    { kind: 'volume', name: 'usb', path: '/mnt/usb', status: 'unchecked' },
    { kind: 'wsl-distribution', name: 'Ubuntu', path: '/', status: 'ready' },
    { kind: 'wsl-distribution', name: 'Debian', path: '/debian', status: 'stopped' },
  ],
}

const t = (key: string, params?: Record<string, unknown>): string =>
  (params === undefined ? key : `${key}(${Object.values(params).map(String).join(',')})`)

function mount(overrides: Partial<DirectoryBrowserProps> = {}) {
  const failures = new Map<string, unknown>()
  const listDirectory = vi.fn(async (path?: string) => {
    const target = path ?? HOME
    if (failures.has(target)) throw failures.get(target)
    return listingOf(target)
  })
  const listPlaces = vi.fn(async () => PLACES)
  const createDirectory = vi.fn(async (path: string, name: string) => {
    TREE[path] = [...(TREE[path] ?? []), name]
    TREE[join(path, name)] = []
    return join(path, name)
  })
  const props: DirectoryBrowserProps = {
    open: true,
    listDirectory,
    listPlaces,
    createDirectory,
    recent: [],
    memory: { last: undefined },
    onOpen: vi.fn(),
    onClose: vi.fn(),
    busy: false,
    t,
    ...overrides,
  }
  const view = render(<DirectoryBrowser {...props} />)
  const rerender = (next: Partial<DirectoryBrowserProps>) => {
    Object.assign(props, next)
    view.rerender(<DirectoryBrowser {...props} />)
  }
  return { view, props, failures, listDirectory, listPlaces, createDirectory, rerender }
}

const list = (): HTMLElement => screen.getByRole('listbox', { name: 'browser.folders' })
const rowNames = (): string[] => within(list()).queryAllByRole('option').map(row => row.textContent ?? '')
const selectedName = (): string | null => within(list()).queryAllByRole('option')
  .find(row => row.getAttribute('aria-selected') === 'true')?.textContent ?? null
const row = (name: string): HTMLElement => within(list()).getByRole('option', { name })
const currentCrumb = (): string | null => screen.queryByRole('navigation', { name: 'browser.path' })
  ?.querySelector('[aria-current="location"]')?.textContent ?? null
const button = (name: string): HTMLButtonElement => screen.getByRole<HTMLButtonElement>('button', { name })
const sidebar = (): HTMLElement => screen.getByRole('navigation', { name: 'browser.sidebar' })
/** A sidebar row by its label, with or without a status caption. */
const place = (label: string, caption?: string): HTMLButtonElement =>
  within(sidebar()).getByRole<HTMLButtonElement>('button', { name: caption === undefined ? label : `${label}${caption}` })

/** Jump with the path field. */
function jump(path: string): void {
  fireEvent.click(button('browser.editPath'))
  const input = screen.getByRole('textbox', { name: 'browser.editPath' })
  fireEvent.change(input, { target: { value: path } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

async function at(name: string): Promise<void> {
  await waitFor(() => { expect(currentCrumb()).toBe(name) })
}

/** Restore the tree after a case that created folders. */
function forget(path: string, name: string): void {
  TREE[path] = (TREE[path] ?? []).filter(child => child !== name)
  Reflect.deleteProperty(TREE, join(path, name))
}

describe('pure helpers', () => {
  it('AC-17: derives the parent of POSIX, drive, and share paths', () => {
    expect(parentPath('/home/u/work')).toBe('/home/u')
    expect(parentPath('/work')).toBe('/')
    expect(parentPath('/home/u/work/')).toBe('/home/u')
    expect(parentPath('/')).toBeUndefined()
    expect(parentPath('C:\\Users\\u\\work')).toBe('C:\\Users\\u')
    expect(parentPath('C:\\work')).toBe('C:\\')
    expect(parentPath('C:\\')).toBeUndefined()
    expect(parentPath('\\\\wsl.localhost\\Ubuntu\\home')).toBe('\\\\wsl.localhost\\Ubuntu')
    expect(parentPath('relative')).toBeUndefined()
  })

  it('AC-15: filters by case-insensitive substring and reveals hidden folders only on request', () => {
    const entries = listingOf(HOME).entries
    expect(visibleEntries(entries, '', false).map(entry => entry.name)).toEqual(['Documents', 'projects'])
    expect(visibleEntries(entries, '', true).map(entry => entry.name)).toEqual(['.config', 'Documents', 'projects'])
    expect(visibleEntries(entries, 'OC', false).map(entry => entry.name)).toEqual(['Documents'])
    expect(visibleEntries(entries, '.co', false).map(entry => entry.name)).toEqual(['.config'])
  })

  it('AC-9: tints well-known folders and draws a glyph for every place kind', () => {
    expect(folderTone('src', false).emblem).toBe('code')
    expect(folderTone('Node_Modules', false).emblem).toBe('box')
    expect(folderTone('.git', true).emblem).toBe('branch')
    expect(folderTone('.cache-x', true)).toEqual(folderTone('.other', true))
    expect(folderTone('plain', false)).not.toEqual(folderTone('.other', true))
    const names = ['src', 'tests', 'docs', 'node_modules', '.git', '.github', 'public', 'dist', 'scripts', 'plain']
    const view = render(
      <div>
        {names.map(name => <FolderGlyph key={name} name={name} />)}
        {names.map(name => <FolderGlyph key={`${name}-open`} name={name} open />)}
        {(['home', 'desktop', 'documents', 'downloads', 'root', 'drive', 'network-drive', 'volume', 'wsl-distribution'] as const)
          .map(kind => <PlaceGlyph key={kind} kind={kind} />)}
        <PlaceGlyph kind="drive" system />
      </div>,
    )
    expect(view.container.querySelectorAll('svg')).toHaveLength(names.length * 2 + 10)
  })
})

describe('DirectoryBrowser', () => {
  it('AC-9: renders the grouped sidebar, recents, highlight, captions, and the WSL note; a row opens its path', async () => {
    const recent = Array.from({ length: 7 }, (_, index) => ({ title: `W${index}`, path: `${HOME}/projects` }))
      .map((entry, index) => ({ ...entry, path: index === 0 ? `${HOME}/projects/alpha` : `${HOME}/w${index}` }))
    mount({ recent, memory: { last: HOME } })
    await at('browser.home')
    await waitFor(() => { expect(screen.getByText('browser.group.places')).toBeTruthy() })
    for (const group of ['browser.group.locations', 'browser.group.wsl', 'browser.group.recent']) {
      expect(screen.getByText(group)).toBeTruthy()
    }
    // Five recents, by title.
    expect(screen.getAllByRole('button', { name: /^W\d$/u })).toHaveLength(5)
    // The folder on screen is highlighted in the sidebar.
    expect(place('browser.home').getAttribute('aria-current')).toBe('location')
    expect(place('browser.place.documents').getAttribute('aria-current')).toBeNull()
    // Status captions and labels.
    expect(place('C:', 'browser.status.unavailable')).toBeTruthy()
    expect(place('Debian', 'browser.status.stopped')).toBeTruthy()
    expect(place('usb')).toBeTruthy()
    expect(screen.getByText('browser.wslNote')).toBeTruthy()
    fireEvent.click(place('browser.place.documents'))
    await at('Documents')
    expect(place('browser.place.documents').getAttribute('aria-current')).toBe('location')
    fireEvent.click(place('W0'))
    await at('alpha')
    expect(place('W0').getAttribute('aria-current')).toBe('location')
    // A distribution root is a place like any other.
    fireEvent.click(place('Ubuntu'))
    await at('/')
  })

  it('AC-9: labels Windows drives, marks the system drive, and names an unnamed distribution', async () => {
    const windowsHome = 'C:\\Users\\u'
    const listDirectory = vi.fn(async () => ({
      path: windowsHome, home: windowsHome, entries: [], truncated: false,
      crumbs: [{ name: 'C:\\', path: 'C:\\', hidden: false }, { name: 'Users', path: 'C:\\Users', hidden: false }, { name: 'u', path: windowsHome, hidden: false }],
    }))
    const listPlaces = vi.fn(async (): Promise<DirectoryPlaces> => ({
      host: 'windows',
      places: [
        { kind: 'drive', name: 'C:', path: 'C:\\', status: 'ready' },
        { kind: 'drive', name: 'D:', path: 'D:\\', status: 'ready' },
        { kind: 'network-drive', name: 'Z:', path: 'Z:\\', status: 'unchecked' },
        { kind: 'root', name: '', path: '/', status: 'ready' },
        { kind: 'desktop', name: '', path: `${windowsHome}\\Desktop`, status: 'ready' },
        { kind: 'downloads', name: '', path: `${windowsHome}\\Downloads`, status: 'ready' },
        { kind: 'wsl-distribution', name: '', path: '/', status: 'ready' },
      ],
    }))
    mount({ listDirectory, listPlaces })
    await waitFor(() => { expect(place('browser.place.drive(C:)')).toBeTruthy() })
    expect(place('browser.place.drive(D:)')).toBeTruthy()
    expect(place('browser.place.networkDrive(Z:)')).toBeTruthy()
    expect(place('browser.place.root')).toBeTruthy()
    expect(place('browser.place.desktop')).toBeTruthy()
    expect(place('browser.place.downloads')).toBeTruthy()
    expect(place('browser.place.thisDistribution')).toBeTruthy()
    // The Windows host shows no inside-WSL note.
    expect(screen.queryByText('browser.wslNote')).toBeNull()
  })

  it('AC-10: a place that times out keeps the folder, shows the error, and stays unavailable until it lists', async () => {
    const harness = mount({ memory: { last: HOME } })
    await at('browser.home')
    await waitFor(() => { expect(place('usb')).toBeTruthy() })
    harness.failures.set('/mnt/usb', unreachable('/mnt/usb', 'timeout'))
    fireEvent.click(place('usb'))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('browser.error.timeout(/mnt/usb)') })
    expect(currentCrumb()).toBe('browser.home')
    expect(place('usb', 'browser.status.unavailable')).toBeTruthy()
    // A later listing that succeeds clears the mark.
    harness.failures.delete('/mnt/usb')
    TREE['/mnt/usb'] = []
    try {
      fireEvent.click(place('usb', 'browser.status.unavailable'))
      await at('usb')
      expect(place('usb').textContent).toBe('usb')
      expect(screen.queryByRole('alert')).toBeNull()
      // A discovered-unavailable drive clears once reached, and a stopped distribution once started.
      fireEvent.click(place('C:', 'browser.status.unavailable'))
      await at('c')
      expect(place('C:')).toBeTruthy()
      TREE['/debian'] = []
      fireEvent.click(place('Debian', 'browser.status.stopped'))
      await at('debian')
      expect(place('Debian')).toBeTruthy()
    } finally {
      Reflect.deleteProperty(TREE, '/mnt/usb')
      Reflect.deleteProperty(TREE, '/debian')
    }
  })

  it('AC-10: localizes every unreachable reason and keeps other Host text', async () => {
    const harness = mount({ memory: { last: HOME } })
    await at('browser.home')
    const cases: [unknown, string][] = [
      [unreachable('/x', 'other-distribution'), 'browser.error.otherDistribution'],
      [unreachable('/x', 'windows-path'), 'browser.error.windowsPath'],
      [unreachable('/x', 'posix-path'), 'browser.error.posixPath'],
      [unreachable('/x', 'mystery'), 'raw host text'],
      [Object.assign(new Error('e'), { rpcError: { code: 'directory-picker/unreachable', message: 'no details', details: null } }), 'no details'],
      [Object.assign(new Error('e'), { rpcError: { code: 'directory-picker/unreadable', message: 'denied' } }), 'denied'],
      [Object.assign(new Error('plain'), { rpcError: null }), 'plain'],
      [Object.assign(new Error('plain2'), { rpcError: 'text' }), 'plain2'],
      [Object.assign(new Error('nomsg'), { rpcError: { code: 'x', message: 7 } }), 'nomsg'],
      ['a bare string', 'a bare string'],
    ]
    for (const [failure, text] of cases) {
      harness.failures.set('/x', failure)
      fireEvent.click(button('browser.editPath'))
      const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'browser.editPath' })
      fireEvent.change(input, { target: { value: '/x' } })
      fireEvent.keyDown(input, { key: 'Enter' })
      await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(text) })
      fireEvent.keyDown(input, { key: 'Escape' })
    }
  })

  it('AC-11: crumbs open; Ctrl+L and the edit zone open the field selected; Enter jumps; Escape restores', async () => {
    const harness = mount({ memory: { last: `${HOME}/Documents/harness` } })
    await at('harness')
    fireEvent.click(screen.getByRole('button', { name: 'Documents' }))
    await at('Documents')
    fireEvent.click(button('browser.editPath'))
    let input = screen.getByRole<HTMLInputElement>('textbox', { name: 'browser.editPath' })
    expect(input.value).toBe(`${HOME}/Documents`)
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length])
    // Open is not offered while the field is up.
    expect(button('browser.open').disabled).toBe(true)
    // A failed jump keeps the field and the error.
    harness.failures.set('/nope', new Error('cannot list /nope'))
    fireEvent.change(input, { target: { value: '/nope' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('cannot list /nope') })
    expect(screen.getByRole('textbox', { name: 'browser.editPath' })).toBe(input)
    // A blank draft goes nowhere; IME composition never submits.
    fireEvent.change(input, { target: { value: '  ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.change(input, { target: { value: '/mnt' } })
    fireEvent.compositionStart(input)
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.compositionEnd(input)
    expect(harness.listDirectory).not.toHaveBeenCalledWith('/mnt', expect.anything())
    fireEvent.keyDown(input, { key: 'Enter' })
    await at('mnt')
    expect(screen.queryByRole('textbox', { name: 'browser.editPath' })).toBeNull()
    // Ctrl+L from the list; Escape restores the crumbs and refocuses the list.
    fireEvent.keyDown(list(), { key: 'l', ctrlKey: true })
    input = screen.getByRole<HTMLInputElement>('textbox', { name: 'browser.editPath' })
    expect(input.value).toBe('/mnt')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'browser.editPath' })).toBeNull()
    expect(document.activeElement).toBe(list())
    // Leaving the field restores the crumbs; a window blur keeps the draft.
    fireEvent.keyDown(list(), { key: 'L', metaKey: true })
    input = screen.getByRole<HTMLInputElement>('textbox', { name: 'browser.editPath' })
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    fireEvent.blur(input)
    expect(screen.getByRole('textbox', { name: 'browser.editPath' })).toBe(input)
    hasFocus.mockReturnValue(true)
    fireEvent.blur(input)
    hasFocus.mockRestore()
    expect(screen.queryByRole('textbox', { name: 'browser.editPath' })).toBeNull()
  })

  it('AC-12: Back, Forward, and Up walk one history; Alt arrows do the same; buttons disable at the ends', async () => {
    mount({ memory: { last: HOME } })
    await at('browser.home')
    expect(button('browser.back').disabled).toBe(true)
    expect(button('browser.forward').disabled).toBe(true)
    fireEvent.keyDown(list(), { key: 'ArrowLeft', altKey: true })
    // A → B → C.
    fireEvent.doubleClick(row('projects'))
    await at('projects')
    fireEvent.doubleClick(row('alpha'))
    await at('alpha')
    fireEvent.click(button('browser.back'))
    await at('projects')
    fireEvent.click(button('browser.back'))
    await at('browser.home')
    expect(button('browser.back').disabled).toBe(true)
    fireEvent.click(button('browser.forward'))
    await at('projects')
    expect(button('browser.forward').disabled).toBe(false)
    // D from B clears Forward.
    fireEvent.doubleClick(row('Beta'))
    await at('Beta')
    expect(button('browser.forward').disabled).toBe(true)
    // Up opens the parent and selects the child it left.
    fireEvent.click(button('browser.up'))
    await at('projects')
    expect(selectedName()).toBe('Beta')
    // Alt+Left / Alt+Right / Alt+Up.
    fireEvent.keyDown(list(), { key: 'ArrowLeft', altKey: true })
    await at('Beta')
    fireEvent.keyDown(list(), { key: 'ArrowRight', altKey: true })
    await at('projects')
    fireEvent.keyDown(list(), { key: 'ArrowUp', altKey: true })
    await at('browser.home')
    expect(selectedName()).toBe('projects')
    // Other Alt chords and the history's ends do nothing.
    fireEvent.keyDown(list(), { key: 'x', altKey: true })
    fireEvent.keyDown(list(), { key: 'ArrowRight', altKey: true })
    fireEvent.keyDown(list(), { key: 'ArrowLeft', altKey: true, ctrlKey: true })
    // Up at the root disables.
    jump('/')
    await at('/')
    expect(button('browser.up').disabled).toBe(true)
    fireEvent.keyDown(list(), { key: 'ArrowUp', altKey: true })
    // Re-listing the same folder pushes nothing.
    fireEvent.click(button('browser.back'))
    await at('browser.home')
    jump('/')
    await at('/')
    jump('/')
    await waitFor(() => { expect(screen.queryByRole('textbox', { name: 'browser.editPath' })).toBeNull() })
    fireEvent.click(button('browser.back'))
    await at('browser.home')
  })

  it('AC-13: click selects, double click enters, Open picks the selection else the folder, Ctrl+Enter picks', async () => {
    const harness = mount({ memory: { last: HOME } })
    await at('browser.home')
    expect(button('browser.open').disabled).toBe(false)
    fireEvent.click(button('browser.open'))
    expect(harness.props.onOpen).toHaveBeenLastCalledWith(HOME)
    fireEvent.mouseDown(row('projects'))
    fireEvent.click(row('projects'))
    expect(selectedName()).toBe('projects')
    expect(document.activeElement).toBe(list())
    fireEvent.click(button('browser.open'))
    expect(harness.props.onOpen).toHaveBeenLastCalledWith(`${HOME}/projects`)
    fireEvent.keyDown(list(), { key: 'Enter', ctrlKey: true })
    expect(harness.props.onOpen).toHaveBeenCalledTimes(3)
    fireEvent.doubleClick(row('projects'))
    await at('projects')
    expect(selectedName()).toBeNull()
    fireEvent.keyDown(list(), { key: 'Enter', metaKey: true })
    expect(harness.props.onOpen).toHaveBeenLastCalledWith(`${HOME}/projects`)
    // With nothing selected, the first Down selects the first row.
    fireEvent.keyDown(list(), { key: 'ArrowDown' })
    expect(selectedName()).toBe('alpha')
  })

  it('AC-14: list and filter keys move, enter, pick, go up once per press, and type into the filter', async () => {
    const harness = mount({ memory: { last: `${HOME}/projects` } })
    await at('projects')
    await waitFor(() => { expect(document.activeElement).toBe(list()) })
    fireEvent.keyDown(list(), { key: 'ArrowUp' })
    expect(selectedName()).toBe('alpha')
    fireEvent.keyDown(list(), { key: 'ArrowDown' })
    fireEvent.keyDown(list(), { key: 'ArrowDown' })
    fireEvent.keyDown(list(), { key: 'ArrowDown' })
    expect(selectedName()).toBe('gamma-alpha')
    fireEvent.keyDown(list(), { key: 'Home' })
    expect(selectedName()).toBe('alpha')
    fireEvent.keyDown(list(), { key: 'End' })
    fireEvent.keyDown(list(), { key: 'ArrowUp' })
    expect(selectedName()).toBe('Beta')
    fireEvent.keyDown(list(), { key: 'ArrowUp' })
    fireEvent.keyDown(list(), { key: 'ArrowUp' })
    expect(selectedName()).toBe('alpha')
    // Keys the list ignores.
    fireEvent.keyDown(list(), { key: ' ' })
    fireEvent.keyDown(list(), { key: 'a', ctrlKey: true })
    fireEvent.keyDown(list(), { key: 'Tab' })
    expect(selectedName()).toBe('alpha')
    // Enter enters; a held Backspace goes up once.
    fireEvent.keyDown(list(), { key: 'Enter' })
    await at('alpha')
    fireEvent.keyDown(list(), { key: 'Enter' })
    fireEvent.keyDown(list(), { key: 'Backspace', repeat: true })
    expect(currentCrumb()).toBe('alpha')
    fireEvent.keyDown(list(), { key: 'Backspace' })
    await at('projects')
    expect(selectedName()).toBe('alpha')
    // A printable key moves into the filter and types it.
    const filter = screen.getByRole<HTMLInputElement>('textbox', { name: 'browser.filter' })
    fireEvent.keyDown(list(), { key: 'B' })
    expect(filter.value).toBe('B')
    expect(document.activeElement).toBe(filter)
    expect(selectedName()).toBe('Beta')
    // Filter keys: arrows move the list, Ctrl+Enter picks, Enter enters.
    fireEvent.change(filter, { target: { value: 'a' } })
    fireEvent.keyDown(filter, { key: 'ArrowDown' })
    expect(selectedName()).toBe('Beta')
    fireEvent.keyDown(filter, { key: 'ArrowUp' })
    expect(selectedName()).toBe('alpha')
    fireEvent.keyDown(filter, { key: 'ArrowLeft' })
    fireEvent.keyDown(filter, { key: 'x', altKey: true })
    fireEvent.keyDown(filter, { key: 'Enter', ctrlKey: true })
    expect(harness.props.onOpen).toHaveBeenLastCalledWith(`${HOME}/projects/alpha`)
    // Escape in the filter clears it and returns to the list, without closing.
    fireEvent.keyDown(filter, { key: 'Escape' })
    expect(filter.value).toBe('')
    expect(document.activeElement).toBe(list())
    expect(harness.props.onClose).not.toHaveBeenCalled()
    fireEvent.change(filter, { target: { value: 'gam' } })
    fireEvent.keyDown(filter, { key: 'Enter' })
    await at('gamma-alpha')
    // Escape in the list clears a filter first, and closes the dialog otherwise.
    fireEvent.keyDown(list(), { key: 'q' })
    fireEvent.keyDown(list(), { key: 'Escape' })
    expect(filter.value).toBe('')
    expect(harness.props.onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(list(), { key: 'Escape' })
    expect(harness.props.onClose).toHaveBeenCalledOnce()
  })

  it('AC-15: the filter narrows by substring, selects the first match, reveals dot-led hidden names, and clears on navigation', async () => {
    mount({ memory: { last: `${HOME}/projects` } })
    await at('projects')
    const filter = screen.getByRole<HTMLInputElement>('textbox', { name: 'browser.filter' })
    fireEvent.change(filter, { target: { value: 'ALPHA' } })
    expect(rowNames()).toEqual(['alpha', 'gamma-alpha'])
    expect(selectedName()).toBe('alpha')
    fireEvent.change(filter, { target: { value: 'zzz' } })
    expect(rowNames()).toEqual([])
    expect(screen.getByText('browser.noMatch(zzz)')).toBeTruthy()
    expect(selectedName()).toBeNull()
    // Arrow keys with nothing to move over do nothing.
    fireEvent.keyDown(filter, { key: 'ArrowDown' })
    fireEvent.keyDown(filter, { key: 'Enter' })
    fireEvent.change(filter, { target: { value: '' } })
    expect(selectedName()).toBeNull()
    fireEvent.click(button('browser.up'))
    await at('browser.home')
    fireEvent.change(filter, { target: { value: '.con' } })
    expect(rowNames()).toEqual(['.config'])
    fireEvent.keyDown(filter, { key: 'Enter' })
    await at('.config')
    expect(filter.value).toBe('')
    expect(screen.getByText('browser.empty')).toBeTruthy()
  })

  it('AC-16: Show hidden files, New folder, the truncation note, and the slow-scan indicator', async () => {
    const harness = mount({ memory: { last: HOME } })
    await at('browser.home')
    expect(rowNames()).toEqual(['Documents', 'projects'])
    fireEvent.click(button('browser.showHidden'))
    expect(button('browser.showHidden').getAttribute('aria-pressed')).toBe('true')
    expect(rowNames()).toEqual(['.config', 'Documents', 'projects'])
    fireEvent.click(button('browser.showHidden'))
    expect(rowNames()).toEqual(['Documents', 'projects'])
    // New folder creates in the current folder and selects the result.
    fireEvent.click(button('browser.newFolder'))
    expect(screen.getByText('browser.createIn(browser.home)')).toBeTruthy()
    const name = screen.getByRole<HTMLInputElement>('textbox', { name: 'browser.folderName' })
    expect(button('browser.create').disabled).toBe(true)
    fireEvent.keyDown(name, { key: 'Enter' })
    fireEvent.change(name, { target: { value: 'fresh' } })
    try {
      fireEvent.keyDown(name, { key: 'Enter' })
      await waitFor(() => { expect(selectedName()).toBe('fresh') })
      expect(harness.createDirectory).toHaveBeenCalledWith(HOME, 'fresh')
      expect(screen.queryByRole('textbox', { name: 'browser.folderName' })).toBeNull()
    } finally {
      forget(HOME, 'fresh')
    }
    // A refused creation keeps the dialog with the error; Escape and Cancel dismiss it.
    harness.createDirectory.mockRejectedValueOnce(Object.assign(new Error('x'), { rpcError: { code: 'directory-picker/exists', message: 'taken' } }))
    fireEvent.click(button('browser.newFolder'))
    fireEvent.change(screen.getByRole('textbox', { name: 'browser.folderName' }), { target: { value: 'Documents' } })
    fireEvent.click(button('browser.create'))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('taken') })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'browser.folderName' }), { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'browser.folderName' })).toBeNull()
    expect(harness.props.onClose).not.toHaveBeenCalled()
    // Escape on the page closes only the nested dialog.
    fireEvent.click(button('browser.newFolder'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'browser.folderName' })).toBeNull()
    expect(harness.props.onClose).not.toHaveBeenCalled()
    fireEvent.click(button('browser.newFolder'))
    fireEvent.compositionStart(screen.getByRole('textbox', { name: 'browser.folderName' }))
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'browser.folderName' }), { key: 'Enter' })
    fireEvent.compositionEnd(screen.getByRole('textbox', { name: 'browser.folderName' }))
    // While the nested dialog is up the parent is inert, and the mask closes only the child.
    fireEvent.keyDown(list(), { key: 'ArrowDown' })
    expect(selectedName()).toBe('fresh')
    fireEvent.click(screen.getAllByRole('button', { name: 'browser.cancel' }).at(-1) as HTMLElement)
    expect(screen.queryByRole('textbox', { name: 'browser.folderName' })).toBeNull()

    // A truncated level says so; a slow scan shows the indicator after its silence window.
    let release: (listing: DirectoryListing) => void = () => {}
    harness.listDirectory.mockImplementationOnce(async () => new Promise<DirectoryListing>((resolve) => { release = resolve }))
    fireEvent.doubleClick(row('projects'))
    await waitFor(() => { expect(screen.getByRole('status').textContent).toBe('browser.loading') }, { timeout: 2000 })
    // Nothing is picked while a scan is in flight.
    const picks = vi.mocked(harness.props.onOpen).mock.calls.length
    fireEvent.keyDown(list(), { key: 'Enter', ctrlKey: true })
    expect(harness.props.onOpen).toHaveBeenCalledTimes(picks)
    await act(async () => { release({ ...listingOf(`${HOME}/projects`), truncated: true }) })
    await at('projects')
    expect(screen.getByRole('status').textContent).toBe('browser.truncated')
  })

  it('AC-17: opens at the newest workspace parent, reopens where it closed, and falls back to home silently', async () => {
    const memory = { last: undefined as string | undefined }
    const harness = mount({ memory, recent: [{ title: 'Alpha', path: `${HOME}/projects/alpha` }] })
    await at('projects')
    fireEvent.doubleClick(row('Beta'))
    await at('Beta')
    harness.rerender({ open: false })
    expect(memory.last).toBe(`${HOME}/projects/Beta`)
    harness.rerender({ open: true })
    await at('Beta')
    expect(button('browser.back').disabled).toBe(true)
    // A remembered folder that no longer lists falls back to home without an error.
    harness.rerender({ open: false })
    memory.last = '/gone'
    harness.rerender({ open: true })
    await at('browser.home')
    expect(screen.queryByRole('alert')).toBeNull()
    // With no memory and no workspaces, the dialog opens at home.
    cleanup()
    const fresh = mount()
    await at('browser.home')
    expect(fresh.listDirectory).toHaveBeenCalledWith(undefined, expect.any(AbortSignal))
  })

  it('stays inert while the owner adopts, ignores late answers after close, and survives a failed discovery', async () => {
    let finishCreate: (path: string) => void = () => {}
    const createDirectory = vi.fn(async () => new Promise<string>((resolve) => { finishCreate = resolve }))
    const harness = mount({ memory: { last: HOME }, listPlaces: vi.fn(async () => { throw new Error('no wsl') }), createDirectory })
    await at('browser.home')
    expect(screen.queryByText('browser.group.places')).toBeNull()
    // A creation that settles after the dialog closed changes nothing.
    fireEvent.click(button('browser.newFolder'))
    fireEvent.change(screen.getByRole('textbox', { name: 'browser.folderName' }), { target: { value: 'late' } })
    fireEvent.click(button('browser.create'))
    // A creation in flight cannot be dismissed.
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'browser.folderName' }), { key: 'Escape' })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('textbox', { name: 'browser.folderName' })).toBeTruthy()
    harness.rerender({ open: false })
    await act(async () => { finishCreate(`${HOME}/late`) })
    harness.rerender({ open: true })
    await at('browser.home')
    // A failed creation after close is ignored too.
    fireEvent.click(button('browser.newFolder'))
    fireEvent.change(screen.getByRole('textbox', { name: 'browser.folderName' }), { target: { value: 'late2' } })
    createDirectory.mockRejectedValueOnce(new Error('late failure'))
    fireEvent.click(button('browser.create'))
    harness.rerender({ open: false })
    await act(async () => { await Promise.resolve() })
    harness.rerender({ open: true })
    await at('browser.home')
    expect(screen.queryByRole('alert')).toBeNull()
    // A listing answering after close does not repopulate the dialog.
    let late: (listing: DirectoryListing) => void = () => {}
    harness.listDirectory.mockImplementationOnce(async () => new Promise<DirectoryListing>((resolve) => { late = resolve }))
    fireEvent.doubleClick(row('projects'))
    harness.rerender({ open: false })
    await act(async () => { late(listingOf(`${HOME}/projects`)) })
    expect(screen.queryByRole('listbox')).toBeNull()
    // Busy: everything that acts goes inert.
    harness.rerender({ open: true, busy: true })
    await at('browser.home')
    expect(button('browser.open').disabled).toBe(true)
    fireEvent.keyDown(list(), { key: 'ArrowDown' })
    fireEvent.keyDown(list(), { key: 'l', ctrlKey: true })
    fireEvent.click(row('projects'))
    fireEvent.doubleClick(row('projects'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(selectedName()).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'browser.editPath' })).toBeNull()
    expect(harness.props.onClose).not.toHaveBeenCalled()
    // A superseded failure is dropped, and unmounting aborts the scan in flight.
    harness.rerender({ busy: false })
    fireEvent.doubleClick(row('projects'))
    await at('projects')
    harness.failures.set(HOME, new Error('slow failure'))
    fireEvent.click(screen.getByRole('button', { name: 'browser.home' }))
    fireEvent.doubleClick(row('alpha'))
    await at('alpha')
    expect(screen.queryByRole('alert')).toBeNull()
    harness.failures.delete(HOME)
    harness.listDirectory.mockImplementationOnce(async () => new Promise<DirectoryListing>(() => {}))
    fireEvent.click(button('browser.up'))
    harness.view.unmount()
  })

  it('offers the path field and the filter when even the home listing fails, and selects nothing it cannot find', async () => {
    const createDirectory = vi.fn(async () => `${HOME}/ghost`)
    const harness = mount({ createDirectory, memory: { last: HOME } })
    await at('browser.home')
    // A created folder the relisting does not show leaves nothing selected.
    fireEvent.click(button('browser.newFolder'))
    fireEvent.change(screen.getByRole('textbox', { name: 'browser.folderName' }), { target: { value: 'ghost' } })
    fireEvent.click(button('browser.create'))
    await waitFor(() => { expect(screen.queryByRole('textbox', { name: 'browser.folderName' })).toBeNull() })
    await waitFor(() => { expect(harness.listDirectory).toHaveBeenCalledTimes(2) })
    expect(selectedName()).toBeNull()
    cleanup()
    const broken = mount({ listDirectory: vi.fn(async () => { throw new Error('home is gone') }) })
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('home is gone') })
    expect(broken.props.onOpen).not.toHaveBeenCalled()
    expect(button('browser.open').disabled).toBe(true)
    expect(button('browser.up').disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: 'browser.filter' }), { target: { value: 'x' } })
    expect(rowNames()).toEqual([])
    fireEvent.click(button('browser.editPath'))
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'browser.editPath' }).value).toBe('')
  })
})
