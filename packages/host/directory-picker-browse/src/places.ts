/**
 * Root discovery for the browse dialog's sidebar: classifies the host
 * (Windows, WSL, macOS, Linux) and lists the places it can reach. Every step
 * is bounded by the probe timeout and degrades to fewer places on failure;
 * nothing touches the network, a network drive, a mounted volume, or a WSL
 * distribution's file system.
 * @module @squidharness/squid-host-directory-picker-browse/places
 */

import { basename, posix } from 'node:path'
import type {
  DirectoryHostKind, DirectoryPlace, DirectoryPlaceKind, DirectoryPlaces,
} from '@squidharness/squid-host-directory-picker'
import type { WslDriveMount } from './wsl.ts'
import {
  isDockerUtilityDistribution, parseAutomountRoot, parseDrvfsMounts, parseWslDefault, parseWslNames,
} from './wsl.ts'

/** One directory child as discovery reads it. */
export interface DiscoveryEntry {
  /** Base name. */
  name: string
  /** Dirent says directory. */
  isDirectory: boolean
  /** Dirent says symbolic link. */
  isSymbolicLink: boolean
}

/** `GetDriveTypeW` result for one logical drive. */
export interface WindowsDrive {
  /** Upper-case drive letter. */
  letter: string
  /** Win32 drive type: 2 removable, 3 fixed, 4 remote, 5 optical, 6 RAM disk; 0 and 1 are not drives. */
  type: number
}

/** Known folders discovery resolves on Windows. */
export type KnownFolderKind = 'desktop' | 'documents' | 'downloads'

/** Host operations discovery runs; injected so every host kind is testable anywhere. */
export interface DiscoveryDeps {
  /** Node platform. */
  platform: NodeJS.Platform
  /** Process environment. */
  env: NodeJS.ProcessEnv
  /** The host account's home directory. */
  home: string
  /** Read a text file; null when it cannot be read. */
  readText: (path: string) => Promise<string | null>
  /** List a directory's children; empty when it cannot be listed. */
  readDir: (path: string) => Promise<DiscoveryEntry[]>
  /** Whether a path is a readable directory (rejects or stalls on a dead device). */
  isDirectory: (path: string) => Promise<boolean>
  /** Run a host command and return its stdout; rejects on failure or abort. */
  run: (command: string, args: readonly string[], signal: AbortSignal) => Promise<string>
  /** Windows logical drives with their types. */
  windowsDrives: () => Promise<WindowsDrive[]>
  /** A Windows known folder's path, or null when it has none. */
  windowsKnownFolder: (kind: KnownFolderKind) => Promise<string | null>
}

/** Discovery tunables from the backend configuration. */
export interface DiscoveryOptions {
  /** False offers only the home directory and runs no command or probe. */
  discover: boolean
  /** Bound on each command and probe. */
  probeTimeoutMs: number
}

/** Host classification shared by discovery and path translation. */
export interface HostEnvironment {
  /** Host kind. */
  kind: DirectoryHostKind
  /** WSL host: this distribution's name, when the environment names it. */
  distribution?: string | undefined
}

const TIMED_OUT = Symbol('timed-out')

/**
 * Run one discovery step under the probe bound. A timeout or failure answers
 * `fallback`; the caller's abort rejects with its reason.
 * @param step - the step, given a signal that aborts at the bound.
 * @param timeoutMs - the bound.
 * @param signal - the caller's lifetime.
 * @param fallback - the answer for a failed or timed-out step.
 * @returns the step's value or the fallback.
 */
export async function bounded<T>(
  step: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  fallback: T,
): Promise<T> {
  signal?.throwIfAborted()
  const controller = new AbortController()
  const stepSignal = signal === undefined ? controller.signal : AbortSignal.any([signal, controller.signal])
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      controller.abort(new Error('discovery step timed out'))
      resolve(TIMED_OUT)
    }, timeoutMs)
  })
  const { promise: aborted, reject: rejectAborted } = Promise.withResolvers<never>()
  const onAbort = (): void => { rejectAborted(signal?.reason as Error) }
  signal?.addEventListener('abort', onAbort, { once: true })
  // Settled after the race when the caller departs later; nobody awaits it then.
  aborted.catch(() => {})
  try {
    const value = await Promise.race([step(stepSignal), timeout, aborted])
    return value === TIMED_OUT ? fallback : value
  } catch (error: unknown) {
    signal?.throwIfAborted()
    // A failing step only means a smaller sidebar; the error has no consumer.
    void error
    return fallback
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * Classify the host: Windows, macOS, WSL (named by `WSL_DISTRO_NAME`, else a
 * `/proc/version` that mentions Microsoft), or plain Linux.
 * @param deps - platform, environment, and file reads.
 * @returns the host kind, with the distribution name on a WSL host when known.
 */
export async function detectHostEnvironment(deps: Pick<DiscoveryDeps, 'platform' | 'env' | 'readText'>): Promise<HostEnvironment> {
  if (deps.platform === 'win32') return { kind: 'windows' }
  if (deps.platform === 'darwin') return { kind: 'macos' }
  const distribution = deps.env.WSL_DISTRO_NAME
  if (distribution !== undefined && distribution !== '') return { kind: 'wsl', distribution }
  const version = await deps.readText('/proc/version')
  return version !== null && /microsoft/iu.test(version) ? { kind: 'wsl' } : { kind: 'linux' }
}

/** One discovered place. */
function place(kind: DirectoryPlaceKind, path: string, status: DirectoryPlace['status'], name = ''): DirectoryPlace {
  return { kind, name, path, status }
}

/** WSL distribution facts from the Windows host's `wsl.exe`. */
export interface WslDistributions {
  /** Every distribution, the default first. */
  names: string[]
  /** Running distributions; undefined when the running list could not be read. */
  running: ReadonlySet<string> | undefined
}

/**
 * List the host's WSL distributions without starting any: names from
 * `wsl.exe -l -q`, the running set from `-l --running -q`, the default from
 * the `*` row of `-l -v`. A missing or failing `wsl.exe` yields none.
 * @param deps - command runner.
 * @param probeTimeoutMs - bound on each command.
 * @param signal - caller lifetime.
 * @returns the distributions, the default first.
 */
export async function windowsDistributions(
  deps: Pick<DiscoveryDeps, 'run'>, probeTimeoutMs: number, signal?: AbortSignal,
): Promise<WslDistributions> {
  const run = (args: string[]) => bounded(stepSignal => deps.run('wsl.exe', args, stepSignal), probeTimeoutMs, signal, null)
  const [listed, running, verbose] = await Promise.all([run(['-l', '-q']), run(['-l', '--running', '-q']), run(['-l', '-v'])])
  const names = listed === null ? [] : parseWslNames(listed)
  const fallbackDefault = verbose === null ? undefined : parseWslDefault(verbose)
  const defaultName = names.find(name => name === fallbackDefault)
  return {
    names: defaultName === undefined ? names : [defaultName, ...names.filter(name => name !== defaultName)],
    running: running === null ? undefined : new Set(parseWslNames(running)),
  }
}

/** XDG user-directory keys for the common folders. */
const XDG_KEYS: Record<KnownFolderKind, string> = {
  desktop: 'XDG_DESKTOP_DIR',
  documents: 'XDG_DOCUMENTS_DIR',
  downloads: 'XDG_DOWNLOAD_DIR',
}

/** Default folder names when `user-dirs.dirs` does not set one. */
const DEFAULT_FOLDER_NAMES: Record<KnownFolderKind, string> = {
  desktop: 'Desktop',
  documents: 'Documents',
  downloads: 'Downloads',
}

const KNOWN_FOLDERS: readonly KnownFolderKind[] = ['desktop', 'documents', 'downloads']

/**
 * Resolve the common folders under a POSIX home from `~/.config/user-dirs.dirs`
 * (`XDG_DESKTOP_DIR="$HOME/Desktop"`), falling back to the English names.
 * A key pointing at the home itself means the folder is disabled.
 * @param home - the home directory.
 * @param userDirs - the file text, or null.
 * @returns the candidate path per kind; null for a disabled folder.
 */
export function xdgFolders(home: string, userDirs: string | null): Record<KnownFolderKind, string | null> {
  const resolved = {} as Record<KnownFolderKind, string | null>
  for (const kind of KNOWN_FOLDERS) {
    const line = new RegExp(`^\\s*${XDG_KEYS[kind]}\\s*=\\s*"([^"]*)"`, 'mu').exec(userDirs ?? '')?.[1]
    const path = line === undefined
      ? posix.join(home, DEFAULT_FOLDER_NAMES[kind])
      : posix.normalize(line.replace(/^\$HOME(?=\/|$)/u, home))
    resolved[kind] = path === home || path === `${home}/` ? null : path
  }
  return resolved
}

/** Home and the common folders that exist under a POSIX home. */
async function posixHomePlaces(deps: DiscoveryDeps, options: DiscoveryOptions, signal?: AbortSignal): Promise<DirectoryPlace[]> {
  const folders = xdgFolders(deps.home, await deps.readText(posix.join(deps.home, '.config', 'user-dirs.dirs')))
  const found = await Promise.all(KNOWN_FOLDERS.map(async (kind) => {
    const path = folders[kind]
    if (path === null) return null
    const exists = await bounded(() => deps.isDirectory(path), options.probeTimeoutMs, signal, false)
    return exists ? place(kind, path, 'ready') : null
  }))
  return [place('home', deps.home, 'ready'), ...found.filter(entry => entry !== null)]
}

/** Directory children of `path` as unprobed volumes (mounted file systems are never touched). */
async function volumesUnder(deps: DiscoveryDeps, path: string): Promise<DirectoryPlace[]> {
  const entries = await deps.readDir(path)
  return entries
    .filter(entry => entry.isDirectory && !entry.isSymbolicLink)
    .sort((left, right) => left.name.localeCompare(right.name))
    .map(entry => place('volume', posix.join(path, entry.name), 'unchecked', entry.name))
}

async function windowsPlaces(deps: DiscoveryDeps, options: DiscoveryOptions, signal?: AbortSignal): Promise<DirectoryPlace[]> {
  const probe = (path: string) => bounded(() => deps.isDirectory(path), options.probeTimeoutMs, signal, false)
  const folders = await Promise.all(KNOWN_FOLDERS.map(async (kind) => {
    const path = await bounded(() => deps.windowsKnownFolder(kind), options.probeTimeoutMs, signal, null)
    if (path === null) return null
    // A folder redirected to a share is offered unprobed: discovery never touches the network.
    if (path.startsWith('\\\\')) return place(kind, path, 'unchecked')
    return await probe(path) ? place(kind, path, 'ready') : null
  }))
  const drives = await Promise.all((await bounded(() => deps.windowsDrives(), options.probeTimeoutMs, signal, []))
    .filter(drive => drive.type >= 2 && drive.type <= 6)
    .map(async (drive) => {
      const path = `${drive.letter}:\\`
      const name = `${drive.letter}:`
      // Remote drives are never probed: a disconnected share would stall or reconnect over the network.
      if (drive.type === 4) return place('network-drive', path, 'unchecked', name)
      return place('drive', path, await probe(path) ? 'ready' : 'unavailable', name)
    }))
  const wsl = await windowsDistributions(deps, options.probeTimeoutMs, signal)
  const distributions = wsl.names
    .filter(name => !isDockerUtilityDistribution(name))
    .map(name => place(
      'wsl-distribution',
      `\\\\wsl.localhost\\${name}`,
      wsl.running === undefined || wsl.running.has(name) ? 'ready' : 'stopped',
      name,
    ))
  return [place('home', deps.home, 'ready'), ...folders.filter(entry => entry !== null), ...drives, ...distributions]
}

/**
 * The Windows drives mounted inside this WSL distribution, from `/proc/mounts`.
 * @param deps - file reads.
 * @returns the drive mounts, and the automount root from `/etc/wsl.conf`.
 */
export async function wslDriveFacts(deps: Pick<DiscoveryDeps, 'readText'>): Promise<{ drives: WslDriveMount[]; automountRoot: string }> {
  const [mounts, conf] = await Promise.all([deps.readText('/proc/mounts'), deps.readText('/etc/wsl.conf')])
  return { drives: parseDrvfsMounts(mounts ?? ''), automountRoot: parseAutomountRoot(conf) }
}

/**
 * Discover every root the host can reach.
 * @param deps - host operations.
 * @param options - discovery switch and probe bound.
 * @param signal - caller lifetime; abort rejects with its reason.
 * @returns the host kind and its places.
 */
export async function discoverPlaces(deps: DiscoveryDeps, options: DiscoveryOptions, signal?: AbortSignal): Promise<DirectoryPlaces> {
  const environment = await detectHostEnvironment(deps)
  if (!options.discover) return { host: environment.kind, places: [place('home', deps.home, 'ready')] }
  switch (environment.kind) {
    case 'windows':
      return { host: 'windows', places: await windowsPlaces(deps, options, signal) }
    case 'wsl': {
      const [home, facts] = await Promise.all([posixHomePlaces(deps, options, signal), wslDriveFacts(deps)])
      const drives = facts.drives.map(drive => place('drive', drive.mountPoint, 'ready', `${drive.letter}:`))
      return { host: 'wsl', places: [...home, ...drives, place('wsl-distribution', '/', 'ready', environment.distribution ?? '')] }
    }
    case 'macos': {
      const home = await posixHomePlaces(deps, options, signal)
      return { host: 'macos', places: [...home, place('root', '/', 'ready'), ...await volumesUnder(deps, '/Volumes')] }
    }
    case 'linux': {
      const home = await posixHomePlaces(deps, options, signal)
      const user = deps.env.USER ?? basename(deps.home)
      const mounts = await Promise.all([`/media/${user}`, `/run/media/${user}`, '/mnt'].map(path => volumesUnder(deps, path)))
      return { host: 'linux', places: [...home, place('root', '/', 'ready'), ...mounts.flat()] }
    }
    /* v8 ignore next 2 -- closed-union backstop; unreachable without a TypeScript contract violation */
    default:
      throw new TypeError(`unknown host kind: ${String(environment.kind satisfies never)}`)
  }
}
