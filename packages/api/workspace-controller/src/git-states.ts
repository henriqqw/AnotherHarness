/** Last-known git state per Workspace, refreshed by bounded file reads. */

import type { Workspace } from '@squidharness/squid-workspace'
import { readWorkspaceGitState, sameGitState } from './git-head.ts'
import type { WorkspaceGitState } from './types.ts'

/** Longest one folder's read may take before its last state is kept. */
const GIT_READ_TIMEOUT_MS = 1_000

const TIMED_OUT: unique symbol = Symbol('timed out')

/** One folder's read: its state, or the marker of a read that exceeded its timeout. */
type ReadResult = WorkspaceGitState | undefined | typeof TIMED_OUT

/** Owns the cached git state of every listed Workspace. */
export class WorkspaceGitStates {
  private readonly states = new Map<string, WorkspaceGitState>()

  /**
   * @param read - folder reader; the file-only reader by default.
   */
  constructor(
    private readonly read: (folder: string) => Promise<WorkspaceGitState | undefined> = readWorkspaceGitState,
  ) {}

  /**
   * Read the cached state of one Workspace.
   * @param workspaceId - Workspace identity.
   * @returns the last state read, or undefined when absent or not read yet.
   */
  get(workspaceId: string): WorkspaceGitState | undefined {
    return this.states.get(workspaceId)
  }

  /**
   * Re-read every listed Workspace concurrently and forget unlisted ones. A
   * read that exceeds its timeout keeps the last state.
   * @param workspaces - current registry rows.
   * @returns the ids whose state changed.
   */
  async refresh(workspaces: readonly Workspace[]): Promise<string[]> {
    const listed = new Set(workspaces.map(workspace => String(workspace.id)))
    for (const id of this.states.keys()) if (!listed.has(id)) this.states.delete(id)
    const results = await Promise.all(workspaces.map(async (workspace): Promise<readonly [string, ReadResult]> => [
      String(workspace.id),
      await withTimeout(this.read(workspace.path)),
    ]))
    const changed: string[] = []
    for (const [id, state] of results) {
      if (state === TIMED_OUT || sameGitState(this.states.get(id), state)) continue
      if (state === undefined) this.states.delete(id)
      else this.states.set(id, state)
      changed.push(id)
    }
    return changed
  }
}

function withTimeout<T>(promise: Promise<T>): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => { resolve(TIMED_OUT) }, GIT_READ_TIMEOUT_MS)
  })
  return Promise.race([promise, timeout]).finally(() => { clearTimeout(timer) })
}
