/**
 * The only place the connector runs the GitHub CLI: executable resolution, the
 * non-interactive environment, bounded output, deadlines, and the parsers for
 * what `gh` prints.
 */

import { homedir } from 'node:os'
import type { Context } from '@squidharness/cordis'
import type { SubprocessHandle } from '@squidharness/squid-subprocess'

/** The GitHub host every command targets. */
export const GITHUB_HOST = 'github.com'

/** The device authorization page `gh` prints for a browser sign-in. */
export const GITHUB_DEVICE_URL = 'https://github.com/login/device'

/**
 * Environment layered onto the subprocess seam's scrubbed parent: no prompt,
 * colour, spinner, update check, or telemetry. Without a prompt `gh` treats
 * the run as non-interactive, so a browser sign-in prints the device code and
 * URL instead of opening a browser itself.
 */
export const GH_ENV: Readonly<Record<string, string>> = {
  GH_PROMPT_DISABLED: '1',
  GH_NO_UPDATE_NOTIFIER: '1',
  GH_NO_EXTENSION_UPDATE_NOTIFIER: '1',
  GH_SPINNER_DISABLED: '1',
  DO_NOT_TRACK: '1',
  NO_COLOR: '1',
  CLICOLOR: '0',
}

/** Bytes kept from each output stream of one command. */
const OUTPUT_MAX_BYTES = 65_536

/** Grace the subprocess seam gives `gh` between terminate and kill. */
const GRACE_MS = 2_000

/** Settings of one runner, from the connector's Config. */
export interface GhSettings {
  /** Bare executable name or absolute path. */
  readonly command: string
  /** Deadline of one short command. */
  readonly timeoutMs: number
}

/** Exit facts and captured text of one finished command. */
export interface GhResult {
  /** Exit code; null when a signal ended the process. */
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  /** Whether the runner's own deadline stopped the command. */
  readonly timedOut: boolean
}

/** Options of one {@link GhRunner.run} call. */
export interface GhRunOptions {
  /** Text written to stdin before it closes; stdin is empty otherwise. */
  readonly stdin?: string
  /** Caller lifetime; abort terminates the command. */
  readonly signal: AbortSignal
}

/** Runs `gh` through `ctx.subprocess`. */
export class GhRunner {
  /**
   * @param ctx - context owning `ctx.subprocess`.
   * @param settings - executable and deadline from Config.
   */
  constructor(private readonly ctx: Context, private readonly settings: GhSettings) {}

  /**
   * Resolve the configured executable.
   * @param signal - caller lifetime.
   * @returns the executable path, or undefined when no executable is found.
   * @throws the abort reason when `signal` aborted during lookup.
   */
  async resolve(signal: AbortSignal): Promise<string | undefined> {
    try {
      return await this.ctx.subprocess.resolveExecutable(this.settings.command, undefined, signal)
    } catch (_executableNotFound) {
      signal.throwIfAborted()
      // Every lookup failure reads as an absent CLI; the Settings page offers the install link.
      return undefined
    }
  }

  /**
   * Run one command to completion and capture its output.
   * @param gh - resolved executable.
   * @param args - arguments after the executable.
   * @param options - stdin text and caller lifetime.
   * @returns exit facts and captured output; a spawn failure reads as exit code null.
   */
  async run(gh: string, args: readonly string[], options: GhRunOptions): Promise<GhResult> {
    const deadline = AbortSignal.timeout(this.settings.timeoutMs)
    const handle = this.spawn(gh, args, options.stdin, 'collect', AbortSignal.any([options.signal, deadline]))
    const outcome = await handle.done.catch((error: unknown) => {
      // A spawn or provider failure has no exit code; the stderr text carries the reason.
      return { exitCode: null, failure: String(error) }
    })
    const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
    return {
      exitCode: outcome.exitCode,
      stdout: handle.collected.stdout?.readFrom(0).text ?? '',
      stderr: 'failure' in outcome ? `${stderr}${outcome.failure}` : stderr,
      timedOut: deadline.aborted && !options.signal.aborted,
    }
  }

  /**
   * Start a long command whose stderr the caller reads as it arrives.
   * @param gh - resolved executable.
   * @param args - arguments after the executable.
   * @param signal - lifetime, including the caller's own deadline.
   * @returns the live handle; stderr is piped, stdout collected.
   */
  start(gh: string, args: readonly string[], signal: AbortSignal): SubprocessHandle {
    return this.spawn(gh, args, undefined, 'pipe', signal)
  }

  private spawn(
    gh: string, args: readonly string[], stdin: string | undefined, stderr: 'collect' | 'pipe', signal: AbortSignal,
  ): SubprocessHandle {
    return this.ctx.subprocess.spawn({
      argv: [gh, ...args],
      cwd: homedir(),
      env: { ...GH_ENV },
      stdio: {
        stdin: stdin === undefined ? 'ignore' : { data: stdin },
        stdout: { maxBytes: OUTPUT_MAX_BYTES },
        stderr: stderr === 'pipe' ? 'pipe' : { maxBytes: OUTPUT_MAX_BYTES },
      },
      graceMs: GRACE_MS,
      signal,
    })
  }
}

/**
 * Read the version from `gh --version` output.
 * @param stdout - the command's output, such as `gh version 2.62.0 (2024-11-14)`.
 * @returns the version, or an empty string when the output names none.
 */
export function parseGhVersion(stdout: string): string {
  return /gh version (\S+)/.exec(stdout)?.[1] ?? ''
}

/** A device code and the page to enter it on. */
export interface DeviceCodePrompt {
  readonly code: string
  readonly url: string
}

/**
 * Find the one-time code and the authorization page in the stderr text of
 * `gh auth login --web`. The page defaults to github.com's device page when the
 * text names none, and a page outside `https://github.com/` is never returned.
 * @param text - stderr text received so far.
 * @returns the prompt once the code line has arrived, otherwise undefined.
 */
export function parseDeviceCode(text: string): DeviceCodePrompt | undefined {
  const code = /one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(text)?.[1]
  if (code === undefined) return undefined
  const url = /(https:\/\/github\.com\/\S*)/.exec(text)?.[1]
  return { code, url: url ?? GITHUB_DEVICE_URL }
}

/** Token shapes GitHub issues, removed from any message as a second line of defence. */
const TOKEN_SHAPES = /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})\b/g

/**
 * Turn CLI output into a one-line message that carries no secret.
 * @param output - stderr text of a failed command.
 * @param secret - a token the command received, removed wherever it appears.
 * @returns the last non-empty line, with the token and token-shaped strings replaced.
 */
export function failureMessage(output: string, secret?: string): string {
  let text = output
  if (secret !== undefined) text = text.split(secret).join('[redacted]')
  text = text.replace(TOKEN_SHAPES, '[redacted]')
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line !== '')
  return lines.at(-1) ?? ''
}
