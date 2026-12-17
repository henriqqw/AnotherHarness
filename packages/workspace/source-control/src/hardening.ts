/**
 * Settings that keep a read of repository state from running commands the
 * repository chose. Git runs `core.fsmonitor` and the `filter.<driver>`
 * commands named in a repository's own configuration during `git status`, so a
 * read turns the monitor off and blanks every filter driver that local or
 * worktree configuration defines. Drivers from system and global configuration
 * belong to the user, such as Git LFS, and stay active. Reads take no optional
 * locks, so they never write the index and never trigger `post-index-change`.
 */

/** Environment for every read: no prompt opens, LFS never downloads, no optional lock is taken, and messages stay in one locale. */
export const GIT_READ_ENV: Readonly<Record<string, string>> = {
  GIT_CONFIG_COUNT: '0',
  GIT_TERMINAL_PROMPT: '0',
  GCM_INTERACTIVE: 'never',
  GIT_ASKPASS: '',
  SSH_ASKPASS: '',
  SSH_ASKPASS_REQUIRE: 'never',
  GIT_LFS_SKIP_SMUDGE: '1',
  GIT_OPTIONAL_LOCKS: '0',
  LC_ALL: 'C',
}

/** `git config` arguments listing every `filter.*` key with the scope that defined it; the command reads files and runs nothing. */
export const FILTER_DRIVER_QUERY: readonly string[] = ['config', '--show-scope', '-z', '--get-regexp', '^filter\\.']

/** Configuration scopes whose filter drivers stay active: they are the user's, not the repository's. */
const USER_SCOPES: ReadonlySet<string> = new Set(['system', 'global'])

/** The filter driver keys a read blanks. */
const DRIVER_COMMANDS = ['clean', 'smudge', 'process'] as const

/** A repository whose configuration cannot be neutralized on the command line. */
export class UnsafeRepositoryConfigError extends Error {
  override readonly name = 'UnsafeRepositoryConfigError'
}

/**
 * Name the filter drivers the repository's own configuration defines.
 * @param stdout - output of {@link FILTER_DRIVER_QUERY}: NUL-terminated `scope`, then `key` and an optional newline-separated value.
 * @returns driver names defined outside system and global configuration, in first-seen order.
 * @throws UnsafeRepositoryConfigError when a driver name contains `=`, which `git -c` cannot express.
 */
export function repositoryFilterDrivers(stdout: string): string[] {
  const fields = stdout.split('\0')
  const drivers = new Set<string>()
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const scope = fields[index]
    const entry = fields[index + 1]
    if (scope === undefined || entry === undefined || USER_SCOPES.has(scope)) continue
    const newline = entry.indexOf('\n')
    const key = newline < 0 ? entry : entry.slice(0, newline)
    const variable = key.lastIndexOf('.')
    if (variable <= 'filter.'.length) continue
    const driver = key.slice('filter.'.length, variable)
    if (driver.includes('=')) throw new UnsafeRepositoryConfigError(`filter driver "${driver}" cannot be disabled on the command line`)
    drivers.add(driver)
  }
  return [...drivers]
}

/**
 * Global options placed before a read subcommand.
 * @param drivers - repository-defined filter drivers from {@link repositoryFilterDrivers}.
 * @returns `-c` arguments that disable the file-system monitor, every transport, and each driver's commands.
 */
export function readHardeningArgs(drivers: readonly string[]): string[] {
  return [
    '-c', 'core.fsmonitor=false',
    '-c', 'protocol.allow=never',
    ...drivers.flatMap(driver => [
      ...DRIVER_COMMANDS.flatMap(command => ['-c', `filter.${driver}.${command}=`]),
      '-c', `filter.${driver}.required=false`,
    ]),
  ]
}
