/** Reconnect-safe Workspace baseline and increment producer. */

import type { Context } from '@squidharness/cordis'
import { Deque } from '@squidharness/squid-deque'
import type { DomainChanged } from '@squidharness/squid-storage-domain'
import type { Workspace, WorkspaceRecord } from '@squidharness/squid-workspace'
import {
  workspaceDomainState,
  workspaceRecord,
  WorkspaceId,
} from '@squidharness/squid-workspace'
import { WorkspaceGitStates } from './git-states.ts'
import type {
  WorkspaceBaseline,
  WorkspaceFollowFrame,
  WorkspaceGitState,
  WorkspaceView,
} from './types.ts'

/** Interval between git `HEAD` re-reads while at least one client follows. */
const GIT_REFRESH_INTERVAL_MS = 3_000

/**
 * Project one authoritative Workspace entity into its Remote value.
 * @param workspace - authoritative registry entity.
 * @param git - last-known git state of its folder; omitted when absent.
 * @returns detached Workspace projection for Remote consumers.
 */
export function workspaceView(workspace: Workspace, git?: WorkspaceGitState): WorkspaceView {
  return {
    workspaceId: workspace.id,
    path: workspace.path,
    title: workspace.title,
    sessionIds: [...workspace.sessionIds],
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
    ...(git === undefined ? {} : { git }),
  }
}

function changedWorkspaceView(workspaceId: string, value: unknown, git: WorkspaceGitState | undefined): WorkspaceView {
  const record: WorkspaceRecord = workspaceRecord.parse(value)
  return {
    workspaceId: WorkspaceId(workspaceId),
    path: record.path,
    title: record.title,
    sessionIds: [...record.sessionIds],
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(git === undefined ? {} : { git }),
  }
}

/** Owns Workspace domain observation and all active follow generations. */
export class WorkspaceFeed {
  private readonly followers = new Set<WorkspaceFollower>()
  private knownIds: Set<string>
  private order: readonly string[]
  private archived: readonly string[]
  private pinned: readonly string[]
  private readonly git: WorkspaceGitStates
  private gitTimer: ReturnType<typeof setInterval> | undefined
  private gitRefresh: Promise<void> | undefined

  /**
   * @param ctx - Host context containing the authoritative Workspace registry.
   * @param git - git state cache; a file-only reader by default.
   */
  constructor(private readonly ctx: Context, git: WorkspaceGitStates = new WorkspaceGitStates()) {
    this.git = git
    const baseline = ctx.workspaceRegistry.list()
    this.knownIds = new Set(baseline.map(workspace => String(workspace.id)))
    this.order = baseline.map(workspace => String(workspace.id))
    this.archived = ctx.workspaceRegistry.archivedSessionIds.map(String)
    this.pinned = ctx.workspaceRegistry.pinnedSessionIds.map(String)
    ctx.on('domain/changed', (change: DomainChanged) => { this.changed(change) })
    ctx.effect(() => () => {
      for (const follower of this.followers) follower.close()
      this.followers.clear()
      this.stopGitRefresh()
    }, 'workspace-controller.feed')
  }

  /**
   * Read the last-known git state of one Workspace folder.
   * @param workspaceId - Workspace identity.
   * @returns the branch or detached commit, or undefined when absent or not read yet.
   */
  gitState(workspaceId: string): WorkspaceGitState | undefined {
    return this.git.get(workspaceId)
  }

  /**
   * Read the complete current projection synchronously.
   * @returns all active Workspaces plus archived and pinned Session identities.
   */
  baseline(): WorkspaceBaseline {
    return {
      items: this.ctx.workspaceRegistry.list().map(workspace => workspaceView(workspace, this.git.get(workspace.id))),
      archivedSessionIds: [...this.ctx.workspaceRegistry.archivedSessionIds],
      pinnedSessionIds: [...this.ctx.workspaceRegistry.pinnedSessionIds],
    }
  }

  /**
   * Open one generation beginning with a complete baseline.
   * @param signal - generation cancellation.
   * @returns baseline followed by ordered Workspace increments.
   */
  async *follow(signal: AbortSignal): AsyncIterable<WorkspaceFollowFrame> {
    signal.throwIfAborted()
    // The opening baseline carries git states read for this generation; a
    // refresh in flight is joined rather than repeated.
    await this.refreshGit()
    signal.throwIfAborted()
    const follower = new WorkspaceFollower()
    this.followers.add(follower)
    this.startGitRefresh()
    try {
      yield { type: 'baseline', value: this.baseline() }
      yield* follower.read(signal)
    } finally {
      this.followers.delete(follower)
      follower.close()
      if (this.followers.size === 0) this.stopGitRefresh()
    }
  }

  private startGitRefresh(): void {
    if (this.gitTimer !== undefined) return
    this.gitTimer = setInterval(() => { void this.refreshGit() }, GIT_REFRESH_INTERVAL_MS)
  }

  private stopGitRefresh(): void {
    clearInterval(this.gitTimer)
    this.gitTimer = undefined
  }

  /** Re-read every Workspace's git state and publish only the rows that changed. */
  private refreshGit(): Promise<void> {
    this.gitRefresh ??= (async () => {
      const changed = await this.git.refresh(this.ctx.workspaceRegistry.list())
      for (const id of changed) {
        const workspace = this.ctx.workspaceRegistry.get(WorkspaceId(id))
        if (workspace === undefined || !this.knownIds.has(id)) continue
        this.publish({ type: 'upsert', workspace: workspaceView(workspace, this.git.get(id)) })
      }
    })().finally(() => { this.gitRefresh = undefined })
    return this.gitRefresh
  }

  private changed(change: DomainChanged): void {
    if (change.domain !== 'workspace') return
    if (change.table === '') {
      if (change.operation !== 'put') return
      const state = workspaceDomainState.parse(change.value)
      const nextOrder = state.workspaceIds.map(String)
      const orderChanged = !sameStrings(this.order, nextOrder)
      for (const id of state.workspaceIds) {
        if (this.knownIds.has(id)) continue
        const workspace = this.ctx.workspaceRegistry.get(id)
        if (workspace === undefined) {
          throw new Error(`committed Workspace registry references missing Workspace "${id}"`)
        }
        this.knownIds.add(id)
        this.publish({ type: 'upsert', workspace: workspaceView(workspace, this.git.get(id)) })
      }
      this.order = nextOrder
      if (orderChanged) this.publish({ type: 'order', workspaceIds: [...state.workspaceIds] })
      const nextArchived = state.archivedSessionIds.map(String)
      if (!sameStrings(this.archived, nextArchived)) {
        this.archived = nextArchived
        this.publish({ type: 'archived', archivedSessionIds: [...state.archivedSessionIds] })
      }
      const nextPinned = state.pinnedSessionIds.map(String)
      if (!sameStrings(this.pinned, nextPinned)) {
        this.pinned = nextPinned
        this.publish({ type: 'pinned', pinnedSessionIds: [...state.pinnedSessionIds] })
      }
      return
    }
    if (change.table !== 'workspaces') return
    if (change.operation === 'deleted') {
      if (!this.knownIds.delete(change.key)) return
      this.publish({ type: 'remove', workspaceId: WorkspaceId(change.key) })
      return
    }
    if (!this.knownIds.has(change.key)) return
    this.publish({
      type: 'upsert',
      workspace: changedWorkspaceView(change.key, change.value, this.git.get(change.key)),
    })
  }

  private publish(frame: Exclude<WorkspaceFollowFrame, { readonly type: 'baseline' }>): void {
    for (const follower of this.followers) follower.push(frame)
  }
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

class WorkspaceFollower {
  private readonly frames = new Deque<WorkspaceFollowFrame>()
  private waiting: (() => void) | undefined
  private closed = false

  push(frame: WorkspaceFollowFrame): void {
    /* v8 ignore next -- closed followers are removed before later publication can reach them. */
    if (this.closed) return
    this.frames.pushBack(frame)
    this.waiting?.()
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.waiting?.()
  }

  async *read(signal: AbortSignal): AsyncIterable<WorkspaceFollowFrame> {
    while (!this.closed && !signal.aborted) {
      const frame = this.frames.popFront()
      if (frame !== undefined) {
        yield frame
        continue
      }
      await this.wait(signal)
    }
  }

  private wait(signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const finish = (): void => {
        signal.removeEventListener('abort', finish)
        /* v8 ignore next -- one read owns the sole installed wait callback. */
        if (this.waiting === finish) this.waiting = undefined
        resolve()
      }
      this.waiting = finish
      signal.addEventListener('abort', finish, { once: true })
      /* v8 ignore next -- native signals and the private queue cannot change during this synchronous setup. */
      if (signal.aborted || this.closed || this.frames.size > 0) finish()
    })
  }
}
