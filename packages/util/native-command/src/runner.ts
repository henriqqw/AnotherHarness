/**
 * Shared no-shell `execFile` runner for host-native OS integrations.
 * @module @squidharness/squid-native-command/runner
 */

import { execFile } from 'node:child_process'

/** Optional process placement for one native command. */
export interface NativeCommandOptions {
  /** Working directory; the Host process directory when omitted. */
  readonly cwd?: string
  /** Complete child environment; the Host process environment when omitted. */
  readonly env?: NodeJS.ProcessEnv
}

/** Testable command boundary; native implementations never invoke a shell. */
export type NativeCommandRunner = (
  command: string,
  args: readonly string[],
  signal: AbortSignal,
  window: 'hidden' | 'visible',
  options?: NativeCommandOptions,
) => Promise<{ stdout: string; stderr: string }>

/**
 * Run a host command with utf8 stdio, abort propagation, and explicit GUI visibility.
 * @param command - executable path or PATH name.
 * @param args - argv (never a shell string).
 * @param signal - caller/connection lifetime; abort terminates the child.
 * @param window - Windows startup visibility: `hidden` for background commands,
 * `visible` for GUI launchers. Ignored on other platforms.
 * @param options - working directory and environment; the Host process's own when omitted.
 * @returns captured stdout/stderr on exit 0.
 */
export const runNativeCommand: NativeCommandRunner = (command, args, signal, window, options = {}) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      [...args],
      {
        encoding: 'utf8',
        signal,
        windowsHide: window === 'hidden',
        ...options.cwd === undefined ? {} : { cwd: options.cwd },
        ...options.env === undefined ? {} : { env: options.env },
      },
      (error, stdout, stderr) => {
        if (error !== null) {
          const failure = Object.assign(new Error(error.message, { cause: error }), {
            code: error.code,
            stdout,
            stderr,
          })
          reject(failure)
          return
        }
        resolve({ stdout, stderr })
      },
    )
  })
