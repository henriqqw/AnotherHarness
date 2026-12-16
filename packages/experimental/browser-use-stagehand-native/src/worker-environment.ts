/** Environment base for isolated Stagehand Workers. */

/** Names Windows `os.tmpdir()` reads, in its casing; a Worker `env` object matches names case-sensitively. */
const WINDOWS_TEMPORARY_DIRECTORY_NAMES = ['TEMP', 'TMP', 'SystemRoot', 'windir'] as const

/**
 * Build the ambient-free environment base for an isolated Worker. On Windows it keeps the set names
 * `os.tmpdir()` reads; without them that call returns the relative `undefined\temp`, and the source
 * loader tsx writes its cache, named after the local user, under the process working directory.
 * @param platform - platform whose `os.tmpdir()` lookup the Worker performs.
 * @param ambient - parent environment that supplies the temporary-directory names.
 * @returns a fresh environment with the set Windows temporary-directory names, empty on other platforms.
 */
export function isolatedWorkerEnvironment(platform: NodeJS.Platform, ambient: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {}
  if (platform !== 'win32') return environment
  for (const name of WINDOWS_TEMPORARY_DIRECTORY_NAMES) {
    const value = ambient[name]
    if (value !== undefined) environment[name] = value
  }
  return environment
}
