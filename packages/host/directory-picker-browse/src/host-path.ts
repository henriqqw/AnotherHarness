/**
 * Translation of typed path forms into the host's own syntax: Windows drive
 * paths, POSIX paths, `\\wsl.localhost\<distro>\…`, `\\wsl$\<distro>\…`, and
 * `/mnt/<letter>/…`. Pure: the caller supplies the host facts, and a form the
 * host cannot reach becomes a refusal reason instead of a guess.
 * @module @squidharness/squid-host-directory-picker-browse/host-path
 */

import type { DirectoryHostKind, DirectoryUnreachableReason } from '@squidharness/squid-host-directory-picker'
import type { WslDriveMount } from './wsl.ts'

/** Host facts a translation reads. */
export interface TranslationFacts {
  /** Host environment. */
  host: DirectoryHostKind
  /** WSL host: this distribution's name, when the environment names it. */
  distribution?: string | undefined
  /** WSL host: the automount root, slash-terminated. */
  automountRoot: string
  /** WSL host: the mounted Windows drives. */
  drives: readonly WslDriveMount[]
  /** Windows host: the default WSL distribution, resolved only for a bare POSIX path. */
  defaultDistribution: () => Promise<string | undefined>
}

/** A translated host path, or why the form cannot reach this host. */
export type Translation = { path: string } | { reason: DirectoryUnreachableReason }

const WSL_UNC = /^(?:\\\\|\/\/)(?:wsl\.localhost|wsl\$)[\\/]+([^\\/]+)(.*)$/iu
const DRIVE = /^([A-Za-z]):(?:[\\/](.*))?$/u
const MNT_DRIVE = /^\/mnt\/([A-Za-z])(?:\/(.*))?$/u

function backslashed(rest: string): string {
  return rest.replaceAll('/', '\\')
}

function slashed(rest: string): string {
  return rest.replaceAll('\\', '/')
}

/**
 * Translate one typed path for the host.
 * @param input - the path as typed.
 * @param facts - the host facts.
 * @returns the host path (unchanged when already native or not a recognized
 * form, so the fully-qualified fence still judges it), or a refusal reason.
 */
export async function translateHostPath(input: string, facts: TranslationFacts): Promise<Translation> {
  const wsl = WSL_UNC.exec(input)
  const drive = DRIVE.exec(input)
  const unc = input.startsWith('\\\\')
  switch (facts.host) {
    case 'windows': {
      if (drive !== null) return { path: `${(drive[1] as string).toUpperCase()}:\\${backslashed(drive[2] ?? '')}` }
      const mnt = MNT_DRIVE.exec(input)
      if (mnt !== null) return { path: `${(mnt[1] as string).toUpperCase()}:\\${backslashed(mnt[2] ?? '')}` }
      if (input.startsWith('/') && !input.startsWith('//')) {
        const distribution = await facts.defaultDistribution()
        if (distribution === undefined) return { reason: 'posix-path' }
        return { path: `\\\\wsl.localhost\\${distribution}${backslashed(input)}` }
      }
      return { path: input }
    }
    case 'wsl': {
      if (drive !== null) {
        const letter = (drive[1] as string).toUpperCase()
        const mounted = facts.drives.find(entry => entry.letter === letter)?.mountPoint
          ?? `${facts.automountRoot}${letter.toLowerCase()}`
        const rest = slashed(drive[2] ?? '')
        return { path: rest === '' ? mounted : `${mounted}/${rest}` }
      }
      if (wsl !== null) {
        const name = wsl[1] as string
        if (facts.distribution !== undefined && facts.distribution.toLowerCase() !== name.toLowerCase()) {
          return { reason: 'other-distribution' }
        }
        const rest = slashed(wsl[2] as string)
        return { path: rest === '' ? '/' : rest }
      }
      if (unc) return { reason: 'windows-path' }
      return { path: input }
    }
    case 'macos':
    case 'linux':
      if (drive !== null || wsl !== null || unc) return { reason: 'windows-path' }
      return { path: input }
    /* v8 ignore next 2 -- closed-union backstop; unreachable without a TypeScript contract violation */
    default:
      return assertNever(facts.host)
  }
}

/* v8 ignore start -- closed-union backstop */
function assertNever(value: never): never {
  throw new TypeError(`unknown host kind: ${String(value)}`)
}
/* v8 ignore stop */
