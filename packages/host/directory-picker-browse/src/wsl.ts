/**
 * Parsers for the WSL facts root discovery and path translation read: the
 * `wsl.exe` list commands on a Windows host, and `/proc/mounts` plus
 * `/etc/wsl.conf` inside a distribution. Pure functions over captured text.
 * @module @squidharness/squid-host-directory-picker-browse/wsl
 */

/** The automount root WSL uses when `/etc/wsl.conf` does not set one. */
export const DEFAULT_AUTOMOUNT_ROOT = '/mnt/'

/**
 * Normalize `wsl.exe` output: without `WSL_UTF8=1` it prints UTF-16LE, which
 * a UTF-8 decode turns into NUL-interleaved text with a leading BOM.
 * @param output - raw command stdout.
 * @returns the plain text, one distribution line per row.
 */
export function wslText(output: string): string {
  return output.replaceAll('\u0000', '').replace(/^\uFEFF/u, '')
}

/**
 * Distribution names from `wsl.exe -l -q` or `wsl.exe -l --running -q`.
 * @param output - raw command stdout.
 * @returns the names in listed order.
 */
export function parseWslNames(output: string): string[] {
  return wslText(output).split(/\r?\n/u).map(line => line.trim()).filter(line => line !== '')
}

/**
 * The default distribution from `wsl.exe -l -v`: the row marked `*`. The
 * header and state words are localized, so only the marker and the first
 * column are read.
 * @param output - raw command stdout.
 * @returns the default distribution, or undefined when no row is marked.
 */
export function parseWslDefault(output: string): string | undefined {
  for (const line of wslText(output).split(/\r?\n/u)) {
    const marked = /^\s*\*\s*(\S+)/u.exec(line)
    if (marked !== null) return marked[1]
  }
  return undefined
}

/**
 * Docker Desktop's utility distributions hold no user files; the sidebar
 * hides them as terminal profiles do, while the path bar still reaches them.
 * @param name - distribution name.
 * @returns whether the distribution belongs to Docker Desktop.
 */
export function isDockerUtilityDistribution(name: string): boolean {
  return name.toLowerCase().startsWith('docker-desktop')
}

/** One Windows drive mounted inside a WSL distribution. */
export interface WslDriveMount {
  /** Upper-case drive letter. */
  letter: string
  /** Absolute mount point, e.g. `/mnt/c`. */
  mountPoint: string
}

/** Decode the octal escapes `/proc/mounts` uses for spaces and backslashes. */
function unescapeMountField(field: string): string {
  return field.replace(/\\([0-7]{3})/gu, (_match, octal: string) => String.fromCharCode(parseInt(octal, 8)))
}

/**
 * Windows drives from `/proc/mounts`: WSL 1 `drvfs` entries and WSL 2 `9p`
 * or `virtiofs` entries carrying `aname=drvfs`. The letter comes from the
 * `path=X:` option, else the device (`C:\`), else a one-letter mount point.
 * @param mounts - `/proc/mounts` text.
 * @returns one entry per drive letter, in mount order.
 */
export function parseDrvfsMounts(mounts: string): WslDriveMount[] {
  const found: WslDriveMount[] = []
  for (const line of mounts.split('\n')) {
    const [rawDevice = '', rawMountPoint = '', type = '', options = ''] = line.trim().split(/\s+/u)
    if (type !== 'drvfs' && !/(?:^|[,;])aname=drvfs(?:[,;]|$)/u.test(options)) continue
    const device = unescapeMountField(rawDevice)
    const mountPoint = unescapeMountField(rawMountPoint)
    const letter = (/(?:^|[,;])path=([A-Za-z]):/u.exec(options)?.[1]
      ?? /^([A-Za-z]):/u.exec(device)?.[1]
      ?? /\/([A-Za-z])$/u.exec(mountPoint)?.[1])?.toUpperCase()
    if (letter === undefined || found.some(drive => drive.letter === letter)) continue
    found.push({ letter, mountPoint })
  }
  return found
}

/**
 * The `[automount] root` of `/etc/wsl.conf`, slash-terminated.
 * @param conf - the file text, or null when it is absent.
 * @returns the configured root, else {@link DEFAULT_AUTOMOUNT_ROOT}.
 */
export function parseAutomountRoot(conf: string | null): string {
  let section = ''
  for (const raw of (conf ?? '').split(/\r?\n/u)) {
    const line = raw.replace(/[#;].*$/u, '').trim()
    const header = /^\[(.+)\]$/u.exec(line)
    if (header !== null) {
      section = (header[1] as string).trim().toLowerCase()
      continue
    }
    const entry = /^root\s*=\s*(.+)$/iu.exec(line)
    if (section !== 'automount' || entry === null) continue
    const value = (entry[1] as string).trim().replace(/^(["'])(.*)\1$/u, '$2')
    if (value.startsWith('/')) return value.endsWith('/') ? value : `${value}/`
  }
  return DEFAULT_AUTOMOUNT_ROOT
}
