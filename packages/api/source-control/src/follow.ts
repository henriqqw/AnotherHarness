/**
 * Live repository snapshots for one workspace. A generation reads the status,
 * yields it, then waits for a nudge (an observed file write, a finished agent
 * turn, a change in the git directory, or an explicit refresh), coalesces the
 * nudges that arrive within the debounce, and reads again. A snapshot equal to
 * the previous one is not sent. Nothing runs on a timer.
 */
import type { ScmSnapshot } from './types.ts'

/** One read of the workspace's repository and the git directory to watch, when there is one. */
export interface SnapshotRead {
  readonly snapshot: ScmSnapshot
  /** Absolute git directory; absent outside a repository. */
  readonly gitDir?: string
}

/** What one generation needs from its owner. */
export interface FollowDeps {
  /**
   * Read the repository once.
   * @param signal - generation lifetime.
   * @returns the snapshot and its git directory.
   */
  readonly read: (signal: AbortSignal) => Promise<SnapshotRead>
  /**
   * Watch a git directory's direct entries.
   * @param gitDir - absolute git directory.
   * @param changed - called on every change.
   * @param signal - generation lifetime.
   * @returns a close function.
   */
  readonly watch: (gitDir: string, changed: () => void, signal: AbortSignal) => Promise<() => Promise<void>>
  /**
   * Subscribe to nudges for this workspace.
   * @param nudge - called for every nudge.
   * @returns the unsubscribe function.
   */
  readonly subscribe: (nudge: () => void) => () => void
  /** Milliseconds nudges are coalesced before a read. */
  readonly debounceMs: number
  /**
   * Report a failure that does not end the generation.
   * @param error - the failure.
   */
  readonly warn: (error: unknown) => void
}

/**
 * Sleep, ending early on abort.
 * @param ms - milliseconds.
 * @param signal - cancellation.
 * @returns once the time passed or the signal aborted.
 */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(finish, ms)
    function finish(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      done()
    }
    signal.addEventListener('abort', finish, { once: true })
  })
}

/**
 * Follow one workspace's repository.
 * @param deps - reader, watcher, nudge source and debounce.
 * @param signal - generation lifetime.
 * @returns the first snapshot, then every different one.
 */
export async function* followRepository(deps: FollowDeps, signal: AbortSignal): AsyncIterable<ScmSnapshot> {
  const aborted = (): boolean => signal.aborted
  let pending = true
  let wake: (() => void) | undefined
  const nudge = (): void => {
    pending = true
    wake?.()
  }
  const unsubscribe = deps.subscribe(nudge)
  signal.addEventListener('abort', nudge, { once: true })
  let watched: { gitDir: string; close: () => Promise<void> } | undefined
  let last: string | undefined
  try {
    while (!aborted()) {
      if (!pending) {
        await new Promise<void>((resolve) => { wake = resolve })
        wake = undefined
        if (aborted()) return
        await delay(deps.debounceMs, signal)
        if (aborted()) return
      }
      pending = false
      const { snapshot, gitDir } = await deps.read(signal)
      if (aborted()) return
      if (gitDir !== watched?.gitDir) {
        const previous = watched
        watched = undefined
        await previous?.close().catch(deps.warn)
        if (gitDir !== undefined) {
          const close = await deps.watch(gitDir, nudge, signal).catch((error: unknown) => {
            deps.warn(error)
            return undefined
          })
          if (close !== undefined) watched = { gitDir, close }
        }
      }
      const key = JSON.stringify(snapshot)
      if (key === last) continue
      last = key
      yield snapshot
    }
  } finally {
    unsubscribe()
    signal.removeEventListener('abort', nudge)
    await watched?.close().catch(deps.warn)
  }
}
