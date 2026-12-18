/**
 * The view's Host calls over the Client Remote: a reconnecting follow of the
 * Session workspace's repository, an immediate refresh, one row's comparison,
 * the branch picker's refs, the Graph's history and a commit's files, a
 * generated commit message, and the operations (stage, commit, checkout, pull,
 * a comparison's block and line actions, ...), each settling to a result the
 * view can show.
 */
import type { ClientRemote } from '@squidharness/squid-api-remotes/client'
import type {
  ScmCheckoutInput, ScmCommitFile, ScmCommitInput, ScmConflictRead, ScmConflictResolution, ScmDiffRequest, ScmDiffResult, ScmDiscardTarget,
  ScmHistory, ScmMessageChunk, ScmMessageModel, ScmPathTarget, ScmPushInput, ScmRefList, ScmResolveTarget, ScmSelectionRequest, ScmSnapshot,
} from '@squidharness/squid-api-source-control/types'
import type { SessionId } from '@squidharness/squid-session/types'

/** How an operation settled: done, or the Host's error code and message. */
export type ScmOperationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly message: string }

/** An operation the view can start; every one resolves the Session's repository on the Host. */
export type ScmOperation =
  | { readonly kind: 'trust' }
  | { readonly kind: 'revokeTrust' }
  | { readonly kind: 'init' }
  | { readonly kind: 'stage'; readonly paths: readonly ScmPathTarget[] }
  | { readonly kind: 'unstage'; readonly paths: readonly ScmPathTarget[] }
  | { readonly kind: 'discard'; readonly paths: readonly ScmDiscardTarget[] }
  | { readonly kind: 'applySelection'; readonly request: ScmSelectionRequest }
  | { readonly kind: 'resolveConflict'; readonly resolution: ScmConflictResolution }
  | { readonly kind: 'markResolved'; readonly targets: readonly ScmResolveTarget[] }
  | { readonly kind: 'commit'; readonly input: ScmCommitInput }
  | { readonly kind: 'undoLastCommit' }
  | { readonly kind: 'checkout'; readonly input: ScmCheckoutInput; readonly stash: boolean }
  | { readonly kind: 'fetch' }
  | { readonly kind: 'pull' }
  | { readonly kind: 'push'; readonly input: ScmPushInput }
  | { readonly kind: 'sync' }
  | { readonly kind: 'stash'; readonly includeUntracked: boolean }
  | { readonly kind: 'stashPop' }
  | { readonly kind: 'abortOperation' }
  | { readonly kind: 'continueOperation' }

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
  /**
   * List the branch picker's refs and the remotes.
   * @param sessionId - the Session whose workspace holds the repository.
   * @returns the refs, or undefined when the call failed.
   */
  readonly refs: (sessionId: SessionId) => Promise<ScmRefList | undefined>
  /**
   * Read one page of the Graph.
   * @param sessionId - the Session whose workspace holds the repository.
   * @param skip - commits already listed.
   * @returns the page, or undefined when the call failed.
   */
  readonly history: (sessionId: SessionId, skip: number) => Promise<ScmHistory | undefined>
  /**
   * List the paths one commit changed against its first parent.
   * @param sessionId - the Session whose workspace holds the repository.
   * @param hash - the commit's full object name.
   * @returns the paths, or undefined when the call failed.
   */
  readonly commitChanges: (sessionId: SessionId, hash: string) => Promise<readonly ScmCommitFile[] | undefined>
  /**
   * List a working file's conflict regions.
   * @param sessionId - the Session whose workspace holds the repository.
   * @param path - the repository-relative path.
   * @returns the regions, or undefined when the call failed.
   */
  readonly conflicts: (sessionId: SessionId, path: string) => Promise<ScmConflictRead | undefined>
  /**
   * Name the model a generated commit message would come from.
   * @param sessionId - the Session whose model answers.
   * @returns the model, or undefined when the call failed.
   */
  readonly messageModel: (sessionId: SessionId) => Promise<ScmMessageModel | undefined>
  /**
   * Draft a commit message from the staged changes, streamed; aborting the signal stops the model.
   * @param sessionId - the Session whose repository and model are used.
   * @param signal - Stop aborts it.
   * @returns the stream of pieces.
   */
  readonly generateMessage: (sessionId: SessionId, signal: AbortSignal) => AsyncIterable<ScmMessageChunk>
  /**
   * Run one operation on the repository.
   * @param sessionId - the Session whose workspace holds the repository.
   * @param operation - what to run.
   * @returns how it settled.
   */
  readonly operate: (sessionId: SessionId, operation: ScmOperation) => Promise<ScmOperationResult>
  /** Open Settings on the Connectors page, when Settings is mounted; an authentication failure links there. */
  readonly openConnectors?: () => void
}

/** The Remote methods each operation maps to. */
type OperationMethod =
  | 'trust' | 'revokeTrust' | 'init' | 'stage' | 'unstage' | 'discard' | 'applySelection' | 'resolveConflict' | 'markResolved' | 'commit' | 'undoLastCommit' | 'checkout' | 'fetch' | 'pull'
  | 'push' | 'sync' | 'stash' | 'stashPop' | 'abortOperation' | 'continueOperation'

/** The slice of the Client Remote the view calls. */
export type SourceControlRemote = Pick<ClientRemote, '$stream'> & {
  readonly sourceControl: Pick<ClientRemote['sourceControl'], 'follow' | 'refresh' | 'diff' | 'refs' | 'history' | 'commitChanges' | 'conflicts'
    | 'messageModel' | 'generateMessage' | OperationMethod>
}

/** The outcome of a Remote call that returns nothing. */
type VoidResult = Awaited<ReturnType<ClientRemote['sourceControl']['trust']>>

/**
 * Call the Remote method of an operation.
 * @param remote - the Remote face.
 * @param id - the Session.
 * @param operation - what to run.
 * @returns the Remote result.
 */
function callOperation(remote: SourceControlRemote['sourceControl'], id: SessionId, operation: ScmOperation): Promise<VoidResult> {
  switch (operation.kind) {
    case 'stage': return remote.stage(id, operation.paths)
    case 'unstage': return remote.unstage(id, operation.paths)
    case 'discard': return remote.discard(id, operation.paths)
    case 'applySelection': return remote.applySelection(id, operation.request)
    case 'resolveConflict': return remote.resolveConflict(id, operation.resolution)
    case 'markResolved': return remote.markResolved(id, operation.targets)
    case 'commit': return remote.commit(id, operation.input)
    case 'checkout': return remote.checkout(id, operation.input, operation.stash)
    case 'push': return remote.push(id, operation.input)
    case 'stash': return remote.stash(id, operation.includeUntracked)
    case 'trust': case 'revokeTrust': case 'init': case 'undoLastCommit': case 'fetch': case 'pull': case 'sync': case 'stashPop':
    case 'abortOperation': case 'continueOperation':
      return remote[operation.kind](id)
  }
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
 * @returns the view's calls.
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
    refs: async (sessionId) => {
      const result = await remote.sourceControl.refs(sessionId)
      return result.ok ? result.value : undefined
    },
    history: async (sessionId, skip) => {
      const result = await remote.sourceControl.history(sessionId, skip)
      return result.ok ? result.value : undefined
    },
    commitChanges: async (sessionId, hash) => {
      const result = await remote.sourceControl.commitChanges(sessionId, hash)
      return result.ok ? result.value : undefined
    },
    conflicts: async (sessionId, path) => {
      const result = await remote.sourceControl.conflicts(sessionId, path)
      return result.ok ? result.value : undefined
    },
    messageModel: async (sessionId) => {
      const result = await remote.sourceControl.messageModel(sessionId)
      return result.ok ? result.value : undefined
    },
    generateMessage: (sessionId, signal) => remote.sourceControl.generateMessage(sessionId, signal),
    operate: async (sessionId, operation) => {
      const result = await callOperation(remote.sourceControl, sessionId, operation)
      return result.ok ? { ok: true } : { ok: false, code: result.error.code, message: result.error.message }
    },
  }
}
