/** Root discovery per host kind over injected fake facts (spec workspace/0002). */

import { describe, expect, it, vi } from 'vitest'
import type { DiscoveryDeps, DiscoveryEntry, WindowsDrive } from '../src/places.ts'
import { bounded, detectHostEnvironment, discoverPlaces, windowsDistributions, xdgFolders } from '../src/places.ts'

const HOME = '/home/user'
const WIN_HOME = 'C:\\Users\\user'

/** UTF-16LE output as a UTF-8 decode of `wsl.exe` presents it. */
function utf16(text: string): string {
  return `\uFEFF${Array.from(text, char => `${char}\u0000`).join('')}`
}

interface FakeOptions {
  platform: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  home?: string
  files?: Record<string, string>
  dirs?: Record<string, DiscoveryEntry[]>
  existing?: readonly string[]
  stalled?: readonly string[]
  /** `wsl.exe` argument line to output; the values `fail` and `stall` reject or never settle. */
  commands?: Record<string, string>
  drives?: WindowsDrive[]
  known?: Record<string, string | null>
}

function fake(options: FakeOptions): DiscoveryDeps & { probed: string[]; ran: string[] } {
  const probed: string[] = []
  const ran: string[] = []
  return {
    probed,
    ran,
    platform: options.platform,
    env: options.env ?? {},
    home: options.home ?? HOME,
    readText: async path => options.files?.[path] ?? null,
    readDir: async path => options.dirs?.[path] ?? [],
    isDirectory: (path) => {
      probed.push(path)
      if (options.stalled?.includes(path)) return new Promise(() => {})
      if (options.existing?.includes(path)) return Promise.resolve(true)
      return Promise.reject(new Error(`not ready: ${path}`))
    },
    run: (command, args, signal) => {
      ran.push([command, ...args].join(' '))
      const answer = options.commands?.[args.join(' ')]
      if (answer === undefined || answer === 'fail') return Promise.reject(new Error('command failed'))
      if (answer === 'stall') {
        return new Promise((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('killed')) }) })
      }
      return Promise.resolve(answer)
    },
    windowsDrives: async () => options.drives ?? [],
    windowsKnownFolder: async kind => options.known?.[kind] ?? null,
  }
}

const dir = (name: string, isSymbolicLink = false): DiscoveryEntry => ({ name, isDirectory: !isSymbolicLink, isSymbolicLink })
const OPTIONS = { discover: true, probeTimeoutMs: 200 }

describe('root discovery', () => {
  it('AC-1: lists Windows drives, known folders, and WSL distributions without touching distributions or network drives', async () => {
    const deps = fake({
      platform: 'win32',
      home: WIN_HOME,
      drives: [
        { letter: 'C', type: 3 }, { letter: 'D', type: 3 }, { letter: 'E', type: 2 },
        { letter: 'G', type: 5 }, { letter: 'Z', type: 4 }, { letter: 'Q', type: 1 },
      ],
      existing: ['C:\\', 'D:\\', 'G:\\', `${WIN_HOME}\\Desktop`, `${WIN_HOME}\\Downloads`],
      known: {
        desktop: `${WIN_HOME}\\Desktop`,
        documents: '\\\\server\\share\\Documents',
        downloads: `${WIN_HOME}\\Downloads`,
      },
      commands: {
        '-l -q': utf16('Debian\r\nUbuntu\r\ndocker-desktop\r\n'),
        '-l --running -q': utf16('Ubuntu\r\ndocker-desktop\r\n'),
        '-l -v': utf16('  NAME      STATE     VERSION\r\n  Debian    Stopped   2\r\n* Ubuntu    Running   2\r\n'),
      },
    })
    const result = await discoverPlaces(deps, OPTIONS)
    expect(result.host).toBe('windows')
    expect(result.places).toEqual([
      { kind: 'home', name: '', path: WIN_HOME, status: 'ready' },
      { kind: 'desktop', name: '', path: `${WIN_HOME}\\Desktop`, status: 'ready' },
      { kind: 'documents', name: '', path: '\\\\server\\share\\Documents', status: 'unchecked' },
      { kind: 'downloads', name: '', path: `${WIN_HOME}\\Downloads`, status: 'ready' },
      { kind: 'drive', name: 'C:', path: 'C:\\', status: 'ready' },
      { kind: 'drive', name: 'D:', path: 'D:\\', status: 'ready' },
      { kind: 'drive', name: 'E:', path: 'E:\\', status: 'unavailable' },
      { kind: 'drive', name: 'G:', path: 'G:\\', status: 'ready' },
      { kind: 'network-drive', name: 'Z:', path: 'Z:\\', status: 'unchecked' },
      { kind: 'wsl-distribution', name: 'Ubuntu', path: '\\\\wsl.localhost\\Ubuntu', status: 'ready' },
      { kind: 'wsl-distribution', name: 'Debian', path: '\\\\wsl.localhost\\Debian', status: 'stopped' },
    ])
    expect(deps.probed.some(path => path.startsWith('Z:') || path.includes('wsl') || path.startsWith('\\\\server'))).toBe(false)
    expect(deps.ran.every(command => command.startsWith('wsl.exe -l'))).toBe(true)
  })

  it('AC-1: omits a missing known folder and treats an unreadable running list as running', async () => {
    const deps = fake({
      platform: 'win32',
      home: WIN_HOME,
      known: { desktop: `${WIN_HOME}\\Desktop`, documents: null },
      commands: { '-l -q': 'Ubuntu\n', '-l -v': 'fail' },
    })
    const result = await discoverPlaces(deps, OPTIONS)
    expect(result.places.map(entry => entry.kind)).toEqual(['home', 'wsl-distribution'])
    expect(result.places[1]?.status).toBe('ready')
  })

  it('AC-2: lists home, XDG folders, the current distribution, and mounted Windows drives inside WSL', async () => {
    const deps = fake({
      platform: 'linux',
      env: { WSL_DISTRO_NAME: 'Ubuntu' },
      files: {
        '/proc/mounts': [
          'drivers /usr/lib/wsl/drivers 9p ro,aname=drivers;fmask=222 0 0',
          'C:\\134 /mnt/c 9p rw,noatime,aname=drvfs;path=C:\\;uid=1;symlinkroot=/mnt/ 0 0',
          'D: /mnt/d drvfs rw,noatime 0 0',
        ].join('\n'),
        [`${HOME}/.config/user-dirs.dirs`]: 'XDG_DESKTOP_DIR="$HOME/Desk"\nXDG_DOWNLOAD_DIR="$HOME"\n',
      },
      existing: [`${HOME}/Desk`, `${HOME}/Documents`],
    })
    const result = await discoverPlaces(deps, OPTIONS)
    expect(result.host).toBe('wsl')
    expect(result.places).toEqual([
      { kind: 'home', name: '', path: HOME, status: 'ready' },
      { kind: 'desktop', name: '', path: `${HOME}/Desk`, status: 'ready' },
      { kind: 'documents', name: '', path: `${HOME}/Documents`, status: 'ready' },
      { kind: 'drive', name: 'C:', path: '/mnt/c', status: 'ready' },
      { kind: 'drive', name: 'D:', path: '/mnt/d', status: 'ready' },
      { kind: 'wsl-distribution', name: 'Ubuntu', path: '/', status: 'ready' },
    ])
    expect(deps.ran).toEqual([])
  })

  it('AC-2: detects WSL from /proc/version when the environment does not name the distribution', async () => {
    const deps = fake({ platform: 'linux', files: { '/proc/version': 'Linux version 6.6-microsoft-standard-WSL2' } })
    expect(await detectHostEnvironment(deps)).toEqual({ kind: 'wsl' })
    const result = await discoverPlaces(deps, OPTIONS)
    expect(result.places.at(-1)).toEqual({ kind: 'wsl-distribution', name: '', path: '/', status: 'ready' })
  })

  it('AC-3: lists the root, home folders, and /Volumes entries on macOS, skipping the link to /', async () => {
    const deps = fake({
      platform: 'darwin',
      dirs: { '/Volumes': [dir('Macintosh HD', true), dir('Data'), dir('Backup')] },
      existing: [`${HOME}/Downloads`],
    })
    const result = await discoverPlaces(deps, OPTIONS)
    expect(result).toEqual({
      host: 'macos',
      places: [
        { kind: 'home', name: '', path: HOME, status: 'ready' },
        { kind: 'downloads', name: '', path: `${HOME}/Downloads`, status: 'ready' },
        { kind: 'root', name: '', path: '/', status: 'ready' },
        { kind: 'volume', name: 'Backup', path: '/Volumes/Backup', status: 'unchecked' },
        { kind: 'volume', name: 'Data', path: '/Volumes/Data', status: 'unchecked' },
      ],
    })
  })

  it('AC-4: lists the root, home folders, and media and /mnt mounts on Linux', async () => {
    const deps = fake({
      platform: 'linux',
      env: { USER: 'user' },
      files: { '/proc/version': 'Linux version 6.8.0-generic' },
      dirs: { '/media/user': [dir('USB')], '/run/media/user': [dir('Disk')], '/mnt': [dir('backup'), { name: 'file', isDirectory: false, isSymbolicLink: false }] },
    })
    const result = await discoverPlaces(deps, OPTIONS)
    expect(result.host).toBe('linux')
    expect(result.places.map(entry => entry.path)).toEqual([HOME, '/', '/media/user/USB', '/run/media/user/Disk', '/mnt/backup'])
    // Without USER the account name comes from the home directory.
    const anonymous = await discoverPlaces(fake({ platform: 'linux', dirs: { '/media/user': [dir('Stick')] } }), OPTIONS)
    expect(anonymous.places.map(entry => entry.path)).toContain('/media/user/Stick')
  })

  it('AC-5: bounds stalled probes and commands, and runs nothing when discovery is off', async () => {
    const deps = fake({
      platform: 'win32',
      home: WIN_HOME,
      drives: [{ letter: 'C', type: 3 }, { letter: 'E', type: 2 }],
      existing: ['C:\\'],
      stalled: ['E:\\'],
      commands: { '-l -q': 'stall', '-l --running -q': 'stall', '-l -v': 'stall' },
    })
    const started = Date.now()
    const result = await discoverPlaces(deps, { discover: true, probeTimeoutMs: 50 })
    expect(Date.now() - started).toBeLessThan(2000)
    expect(result.places.map(entry => `${entry.path}:${entry.status}`)).toEqual([`${WIN_HOME}:ready`, 'C:\\:ready', 'E:\\:unavailable'])

    const off = fake({ platform: 'win32', home: WIN_HOME, drives: [{ letter: 'C', type: 3 }] })
    expect(await discoverPlaces(off, { discover: false, probeTimeoutMs: 50 })).toEqual({
      host: 'windows', places: [{ kind: 'home', name: '', path: WIN_HOME, status: 'ready' }],
    })
    expect(off.probed).toEqual([])
    expect(off.ran).toEqual([])
  })

  it('AC-5: rejects with the caller reason when the caller aborts', async () => {
    const controller = new AbortController()
    const pending = bounded(() => new Promise<number>(() => {}), 10_000, controller.signal, 0)
    controller.abort(new Error('closed'))
    await expect(pending).rejects.toThrow('closed')
    await expect(bounded(async () => 1, 100, controller.signal, 0)).rejects.toThrow('closed')
    // A failing step under a live caller answers the fallback; a settled step clears its listener.
    const live = new AbortController()
    expect(await bounded(() => Promise.reject(new Error('boom')), 100, live.signal, 7)).toBe(7)
    expect(await bounded(async () => 3, 100, live.signal, 7)).toBe(3)
    live.abort(new Error('later'))
    expect(await bounded(async () => 4, 100, undefined, 7)).toBe(4)
  })

  it('orders the default distribution first and keeps listed order without one', async () => {
    const run = vi.fn(async (_command: string, args: readonly string[]) => {
      if (args.join(' ') === '-l -q') return 'A\nB\n'
      throw new Error('no')
    })
    expect(await windowsDistributions({ run }, 100)).toEqual({ names: ['A', 'B'], running: undefined })
  })

  it('resolves XDG folders, treating a folder at the home itself as disabled', () => {
    expect(xdgFolders(HOME, null)).toEqual({
      desktop: `${HOME}/Desktop`, documents: `${HOME}/Documents`, downloads: `${HOME}/Downloads`,
    })
    expect(xdgFolders(HOME, 'XDG_DOCUMENTS_DIR="/data/docs"\nXDG_DESKTOP_DIR="$HOME/"').desktop).toBeNull()
    expect(xdgFolders(HOME, 'XDG_DOCUMENTS_DIR="/data/docs"').documents).toBe('/data/docs')
  })
})
