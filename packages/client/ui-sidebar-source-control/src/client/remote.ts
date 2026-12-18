/**
 * The view's Host calls over the Client Remote: a reconnecting follow of the
 * Session workspace's repository, an immediate refresh, and one row's comparison.
 */
import type { ClientRemote } from '@squidharness/squid-api-remotes/client'
import type { ScmDiffRequest, ScmDiffResult, ScmSnapshot } from '@squidharness/squid-api-source-control/types'
import type { SessionId } from '@squidharness/squid-session/types'

/** What the view asks the Host for. */
export interface SourceControlInjected {
  /**
   * Follow the Session workspace's repository until the signal aborts; a dropped carrier reconnects.
   * @param sessionId - the Session whose workspace is followed.
   * @param signal - the view's lifetime.
   * @returns every snapshot the Host sends.
   */
  readonly follow: (sessionId: SessionId, signal: AbortSignal) => AsyncIterable<ScmSnapshot>
  /**
   * Read the repository now and wake its follows.
   * @param sessionId - the Session whose workspace is read.
   * @returns the snapshot, or undefined when the call failed.
   */
  readonly refresh: (sessionId: SessionId) => Promise<ScmSnapshot | undefined>
  /**
   * Compare one changed path as its group defines the comparison.
   * @param sessionId - the Session whose workspace holds the repository.
   * @param request - the row's path, side, and rename source.
   * @returns the comparison, or undefined when the call failed.
   */
  readonly diff: (sessionId: SessionId, request: ScmDiffRequest) => Promise<ScmDiffResult | undefined>
}

/** The slice of the Client Remote the view calls. */
export type SourceControlRemote = Pick<ClientRemote, '$stream'> & {
  readonly sourceControl: Pick<ClientRemote['sourceControl'], 'follow' | 'refresh' | 'diff'>
}

/**
 * Read a signal's state after an await, when the checker still holds the narrowed value.
 * @param signal - the signal to read.
 * @returns whether it has aborted.
 */
function aborted(signal: AbortSignal): boolean {
  return signal.aborted
}

/**
 * Bind the view's calls to the Client Remote.
 * @param remote - the Client Remote.
 * @returns the follow, refresh, and diff functions.
 */
export function sourceControlCalls(remote: SourceControlRemote): SourceControlInjected {
  return {
    async *follow(sessionId, signal) {
      if (signal.aborted) return
      const stream = remote.$stream<ScmSnapshot>({
        name: `source control ${sessionId}`,
        open: lifetime => remote.sourceControl.follow(sessionId, lifetime),
        ended: () => new Error('Source control follow ended'),
      })
      const abort = (): void => { void stream.dispose() }
      signal.addEventListener('abort', abort, { once: true })
      try {
        for await (const item of stream) {
          // The abort listener disposes the stream, but an item already in flight still arrives.
          if (aborted(signal)) return
          item.accept()
          yield item.value
        }
      } finally {
        signal.removeEventListener('abort', abort)
        await stream.dispose()
      }
    },
    refresh: async (sessionId) => {
      const result = await remote.sourceControl.refresh(sessionId)
      return result.ok ? result.value : undefined
    },
    diff: async (sessionId, request) => {
      const result = await remote.sourceControl.diff(sessionId, request)
      return result.ok ? result.value : undefined
    },
  }
}
