/**
 * Shared filesystem path helpers for SQUID user data.
 *
 * @module @squidharness/squid-home-paths
 */

import { closeSync, existsSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { opendir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

/** Directory name for the default SQUID home under the OS home. */
export const SQUID_HOME_DIR_NAME = '.squid'

/** Stable user-facing display form for the default SQUID home. */
export const DEFAULT_SQUID_HOME_DISPLAY = `~/${SQUID_HOME_DIR_NAME}`

/** Environment variable that overrides the default SQUID home. */
export const SQUID_HOME_ENV = 'SQUID_HOME'

/** Directory name for the default shared agent configuration root under the OS home. */
export const AGENTS_HOME_DIR_NAME = '.agents'

/** Stable user-facing display form for the default shared agent configuration root. */
export const DEFAULT_AGENTS_HOME_DISPLAY = `~/${AGENTS_HOME_DIR_NAME}`

/** Environment variable that overrides the default shared agent configuration root. */
export const AGENTS_HOME_ENV = 'SQUID_AGENTS_HOME'

/**
 * Give a native filesystem watcher one canonical spelling of a path, even
 * when its final components do not exist yet. The deepest existing ancestor
 * is resolved through {@link realpath}; when a suffix is missing, that
 * ancestor is also proved to be an enumerable directory before the suffix is
 * restored. This prevents Windows from treating a regular-file ancestor as
 * ordinary absence, and prevents short-name aliases from being mixed with
 * long paths emitted by the native watcher backend.
 * @param path - Watch target or root, resolved against the current directory.
 * @returns the target with its existing ancestor canonicalized.
 * @throws when ancestor traversal encounters an error other than absence, or
 * the existing ancestor of a missing suffix is not an enumerable directory.
 */
export async function canonicalizeWatchPath(path: string): Promise<string> {
  let current = resolve(path)
  const missing: string[] = []
  while (true) {
    try {
      const canonical = await realpath(current)
      if (missing.length > 0) {
        // A Windows file-as-parent probe reports ENOENT. Opening the resolved
        // ancestor preserves the cross-platform directory requirement.
        const directory = await opendir(canonical)
        await directory.close()
      }
      return join(canonical, ...missing.reverse())
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const parent = dirname(current)
      /* v8 ignore next -- a filesystem root exists, so traversal resolves before this guard */
      if (parent === current) throw error
      missing.push(basename(current))
      current = parent
    }
  }
}

/**
 * Resolve the default SQUID home using Node's platform path rules.
 * @returns the absolute default harness home path.
 */
export function defaultSquidHome(): string {
  return join(homedir(), SQUID_HOME_DIR_NAME)
}

/**
 * Resolve the default shared agent configuration root using Node's platform path rules.
 * @returns the absolute default shared agent configuration root.
 */
export function defaultAgentsHome(): string {
  return join(homedir(), AGENTS_HOME_DIR_NAME)
}

/**
 * Expand supported tilde prefixes against the operating-system home.
 * @param path - configured path that may begin with `~`, `~/`, or `~\`.
 * @returns the expanded path, or the original value when no supported prefix is present.
 */
export function expandHomePath(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homedir(), path.slice(2))
  return path
}

/**
 * Resolve one user-data root from an explicit path, an environment override, and a default.
 * @param configured - explicit path, which has highest precedence.
 * @param env - environment mapping to read.
 * @param envName - environment variable that overrides the default.
 * @param fallback - default root, used when neither the explicit path nor the environment provides one.
 * @returns the normalized absolute root.
 */
function resolveRoot(
  configured: string | undefined,
  env: Record<string, string | undefined>,
  envName: string,
  fallback: () => string,
): string {
  const fromEnv = env[envName]
  const selected = configured ?? (fromEnv !== undefined && fromEnv.trim().length > 0 ? fromEnv : fallback())
  return resolve(expandHomePath(selected))
}

/**
 * Label one resolved user-data root symbolically for user-facing display.
 * @param resolvedRoot - absolute path returned by the matching resolver.
 * @param defaultRoot - absolute default root whose symbolic label applies to a match.
 * @param defaultLabel - symbolic label for the default root.
 * @param envName - environment variable name that labels any other root.
 * @returns the symbolic label.
 */
function rootDisplay(resolvedRoot: string, defaultRoot: string, defaultLabel: string, envName: string): string {
  return resolvedRoot === resolve(defaultRoot) ? defaultLabel : `$${envName}`
}

/**
 * Resolve the single-root SQUID home.
 *
 * Precedence, highest first: an explicit configured path, `$SQUID_HOME`, then
 * `~/.squid`. The harness keeps all user data under one root. An empty or
 * whitespace-only `$SQUID_HOME` is treated as unset, so a blank override never
 * resolves the home to the current working directory.
 * @param configured - explicit harness-home override, which has highest precedence.
 * @param env - environment mapping used to read `SQUID_HOME`.
 * @returns the normalized absolute harness home path.
 */
export function resolveSquidHome(configured?: string, env: Record<string, string | undefined> = process.env): string {
  return resolveRoot(configured, env, SQUID_HOME_ENV, defaultSquidHome)
}

/**
 * Resolve the shared agent configuration root.
 *
 * Precedence, highest first: an explicit configured path, `$SQUID_AGENTS_HOME`,
 * then `~/.agents`. The root holds configuration shared with other agent tools,
 * so it stays independent of the SQUID home. An empty or
 * whitespace-only `$SQUID_AGENTS_HOME` is treated as unset, so a blank override
 * never resolves the root to the current working directory.
 * @param configured - explicit shared-root override, which has highest precedence.
 * @param env - environment mapping used to read `SQUID_AGENTS_HOME`.
 * @returns the normalized absolute shared agent configuration root.
 */
export function resolveAgentsHome(configured?: string, env: Record<string, string | undefined> = process.env): string {
  return resolveRoot(configured, env, AGENTS_HOME_ENV, defaultAgentsHome)
}

/**
 * Join path segments onto the resolved SQUID home.
 * @param segments - path segments appended to the Harness home; an empty list returns the home itself.
 * @returns the normalized absolute joined path.
 */
export function squidHomePath(...segments: string[]): string {
  return join(resolveSquidHome(), ...segments)
}

/**
 * Join path segments onto the resolved Harness home's `cache` directory without creating it; no arguments returns the directory itself.
 * @param optionsOrSegment - explicit home override, or the first path segment; omission uses the default home resolution.
 * @param segments - additional path segments after the first child, if any.
 * @returns the normalized absolute cache path.
 */
export function squidCachePath(optionsOrSegment: { squidHome?: string } | string = {}, ...segments: string[]): string {
  if (typeof optionsOrSegment === 'string') return squidHomePath('cache', optionsOrSegment, ...segments)
  return join(resolveSquidHome(optionsOrSegment.squidHome), 'cache', ...segments)
}

/**
 * Describe a resolved harness home symbolically for user-facing display.
 *
 * It never returns an absolute machine path: the default home is labelled
 * `~/.squid`, and any configured home is labelled `$SQUID_HOME`.
 * @param resolvedHome - the absolute path returned by {@link resolveSquidHome}.
 * @returns `~/.squid` for the default home, otherwise `$SQUID_HOME`.
 */
export function squidHomeDisplay(resolvedHome: string): string {
  return rootDisplay(resolvedHome, defaultSquidHome(), DEFAULT_SQUID_HOME_DISPLAY, SQUID_HOME_ENV)
}

/**
 * Describe a resolved shared agent configuration root symbolically for user-facing display.
 *
 * It never returns an absolute machine path: the default root is labelled
 * `~/.agents`, and any configured root is labelled `$SQUID_AGENTS_HOME`.
 * @param resolvedHome - the absolute path returned by {@link resolveAgentsHome}.
 * @returns `~/.agents` for the default root, otherwise `$SQUID_AGENTS_HOME`.
 */
export function agentsHomeDisplay(resolvedHome: string): string {
  return rootDisplay(resolvedHome, defaultAgentsHome(), DEFAULT_AGENTS_HOME_DISPLAY, AGENTS_HOME_ENV)
}

/*
 * One-time migration of user data written under the pre-SQUID product name.
 *
 * The product was named AnotherHarness before it became SQUID. Installations
 * from that period keep their harness home in `~/.ah`, may still export
 * `AH_*` variables, and Desktop keeps its data under the old product
 * directory. {@link prepareSquidHome} and {@link migrateLegacyDirectory} move
 * those directories once, before any process opens them. Nothing is deleted:
 * a failed rename leaves the old directory in place and reports the failure.
 * Rationale: [spec 0007](../../../../specs/client/0007-rename-to-squid.md).
 */

/** Directory name of the harness home before the SQUID rename. */
export const LEGACY_HOME_DIR_NAME = '.ah'

/** Marker file written inside a directory that was moved from its pre-SQUID location. */
export const LEGACY_MIGRATION_MARKER = '.migrated-from-ah'

/** Environment-variable prefix used before the SQUID rename. */
export const LEGACY_ENV_PREFIX = 'AH_'

/** A legacy directory rename that failed; the old directory is left untouched. */
export class LegacyDirectoryMigrationError extends Error {
  /**
   * @param from - pre-SQUID directory that was not moved.
   * @param to - SQUID directory that was not created.
   * @param cause - filesystem error raised by the rename.
   */
  constructor(readonly from: string, readonly to: string, cause: unknown) {
    super(`could not move ${from} to ${to}; close every running SQUID or AnotherHarness process and start again`, { cause })
    this.name = 'LegacyDirectoryMigrationError'
  }
}

/** Outcome of one legacy directory migration. */
export type LegacyDirectoryMigration =
  | { readonly kind: 'absent' }
  | { readonly kind: 'moved'; readonly from: string; readonly to: string }
  | { readonly kind: 'both-exist'; readonly from: string; readonly to: string }

/**
 * Rename a pre-SQUID directory to its SQUID location once.
 *
 * When only `from` exists it is renamed to `to` and {@link LEGACY_MIGRATION_MARKER}
 * is written inside it. When `to` already exists nothing moves, so a second call
 * is a no-op. A sibling `<to>.migrating` lock file keeps two starting processes
 * from racing; the loser observes `to` after the winner finishes or fails loud.
 * @param from - pre-SQUID directory.
 * @param to - SQUID directory on the same volume.
 * @returns what happened.
 * @throws LegacyDirectoryMigrationError when the rename fails or the lock is held by another process.
 */
export function migrateLegacyDirectory(from: string, to: string): LegacyDirectoryMigration {
  if (!existsSync(from)) return { kind: 'absent' }
  if (existsSync(to)) return { kind: 'both-exist', from, to }
  const lock = `${to}.migrating`
  let handle: number
  try {
    handle = openSync(lock, 'wx')
  } catch (error) {
    if (existsSync(to)) return { kind: 'both-exist', from, to }
    throw new LegacyDirectoryMigrationError(from, to, error)
  }
  try {
    renameSync(from, to)
    writeFileSync(join(to, LEGACY_MIGRATION_MARKER), `${from}\n`)
    return { kind: 'moved', from, to }
  } catch (error) {
    throw new LegacyDirectoryMigrationError(from, to, error)
  } finally {
    closeSync(handle)
    rmSync(lock, { force: true })
  }
}

/**
 * List the pre-SQUID environment variables that are set, with their SQUID names.
 * @param env - environment mapping to inspect.
 * @returns one `[old, new]` pair per set `AH_*` variable, sorted by old name.
 */
export function legacyEnvironmentVariables(env: Record<string, string | undefined>): Array<readonly [string, string]> {
  return Object.keys(env)
    .filter(name => name.startsWith(LEGACY_ENV_PREFIX) && env[name] !== undefined)
    .sort()
    .map(name => [name, `SQUID_${name.slice(LEGACY_ENV_PREFIX.length)}`] as const)
}

/** Result of {@link prepareSquidHome}: what moved and what the user should be told. */
export interface SquidHomePreparation {
  /** Outcome of the default-home migration; `absent` when `$SQUID_HOME` selects another home. */
  readonly home: LegacyDirectoryMigration
  /** One-line warnings for the user, in display order. */
  readonly warnings: readonly string[]
}

/**
 * Move `~/.ah` to `~/.squid` once and report ignored `AH_*` variables.
 *
 * Call before anything resolves or opens the harness home. A configured
 * `$SQUID_HOME` disables the directory move, because the default home is not
 * in use. Old `AH_*` values are never read.
 * @param env - process environment.
 * @param osHome - operating-system home directory.
 * @returns the migration outcome and the warnings to print.
 * @throws LegacyDirectoryMigrationError when `~/.ah` exists alone and cannot be moved.
 */
export function prepareSquidHome(
  env: Record<string, string | undefined> = process.env,
  osHome: string = homedir(),
): SquidHomePreparation {
  const warnings: string[] = []
  const custom = env[SQUID_HOME_ENV]
  const home = custom !== undefined && custom.trim().length > 0
    ? { kind: 'absent' } as const
    : migrateLegacyDirectory(join(osHome, LEGACY_HOME_DIR_NAME), join(osHome, SQUID_HOME_DIR_NAME))
  if (home.kind === 'moved') warnings.push(`squid: moved ${home.from} to ${home.to}`)
  if (home.kind === 'both-exist') warnings.push(`squid: ${home.from} and ${home.to} both exist; using ${home.to} and leaving ${home.from} untouched`)
  for (const [legacy, current] of legacyEnvironmentVariables(env)) {
    warnings.push(`squid: ignoring ${legacy}; rename it to ${current}`)
  }
  return { home, warnings }
}
