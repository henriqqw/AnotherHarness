/**
 * Completion notifications (specs/client/0009): turn consecutive Session
 * status snapshots into one notification per running → idle or running →
 * waiting transition. Transitions inside one coalescing window share a single
 * notification, and a Session that resumes running before the window closes
 * drops its pending transition, so a quick flip notifies once. The watcher
 * only composes local text from the Session title and its state; showing,
 * sound, badges and focus belong to the caller's presenter.
 */
import type { SessionId } from '@squidharness/squid-session/types'
import type { HostObservable } from '@squidharness/squid-client-ui-slots'
import type { SessionStatus, SessionStatusSnapshot } from './index.ts'

/** What a Session did when it stopped running. */
export type CompletionState = 'finished' | 'waiting'

/** One running → idle or running → waiting transition. */
export interface CompletionTransition {
  readonly sessionId: SessionId
  readonly state: CompletionState
}

/** Localized notification copy, read when a notification is composed. */
export interface CompletionLabels {
  /** Body of a Session that finished its turn. */
  readonly finished: string
  /** Body of a Session that waits for an approval or an answer. */
  readonly waiting: string
  /**
   * Title of a coalesced notification.
   * @param count - number of Sessions in the notification.
   * @param state - `waiting` when every covered Session waits, else `finished`.
   * @returns the localized title, for example "3 Sessions finished".
   */
  readonly many: (count: number, state: CompletionState) => string
}

/** One notification ready for a presenter. Text holds only Session titles and states. */
export interface CompletionNotification {
  readonly title: string
  readonly body: string
  /** Sessions the notification covers, in transition order. */
  readonly sessionIds: readonly SessionId[]
  /** State of the first covered Session. */
  readonly state: CompletionState
  /** Whether the presenter should play a sound. */
  readonly sound: boolean
  /** Open the first covered Session; presenters call it when the user clicks the notification. */
  readonly activate: () => void
}

/** Caller-owned policy and presentation of one completion watcher. */
export interface CompletionWatchOptions {
  /** Whether the user turned notifications on. */
  readonly enabled: () => boolean
  /** Whether the user asked for a sound. */
  readonly sound: () => boolean
  /** Whether the app window has focus; a focused window shows no notification. */
  readonly windowFocused: () => boolean
  /** Whether a Session must stay quiet, for example because its Workspace is muted. */
  readonly silenced: (sessionId: SessionId) => boolean
  /** Display title of a Session. */
  readonly title: (sessionId: SessionId) => string
  /** Current localized copy. */
  readonly labels: () => CompletionLabels
  /** Present one notification. */
  readonly show: (notification: CompletionNotification) => void
  /** Focus the app and open a Session after a notification click. */
  readonly activate: (sessionId: SessionId) => void
  /** Observe every transition of a Session that is not silenced, shown or not. */
  readonly observed?: ((transition: CompletionTransition) => void) | undefined
  /** Receive the finished-unseen count now and whenever it changes, for an app badge. */
  readonly badge?: ((count: number) => void) | undefined
  /** Coalescing window; defaults to {@link COMPLETION_COALESCE_MS}. */
  readonly coalesceMs?: number | undefined
}

/** Transitions within this window share one notification (spec risk mitigation). */
export const COMPLETION_COALESCE_MS = 2_000

type Phase = 'running' | 'waiting' | 'idle'

function phaseOf(status: SessionStatus | undefined): Phase | undefined {
  if (status === undefined) return undefined
  if (status.pendingInteraction !== undefined) return 'waiting'
  return status.running === true ? 'running' : 'idle'
}

/**
 * Transitions from running to idle or to waiting between two status snapshots.
 * @param previous - earlier snapshot.
 * @param next - later snapshot.
 * @returns one transition per Session that stopped running, in snapshot order.
 */
export function completionTransitions(
  previous: SessionStatusSnapshot,
  next: SessionStatusSnapshot,
): CompletionTransition[] {
  const transitions: CompletionTransition[] = []
  for (const [sessionId, status] of next) {
    if (phaseOf(previous.get(sessionId)) !== 'running') continue
    const phase = phaseOf(status)
    if (phase === 'idle') transitions.push({ sessionId, state: 'finished' })
    else if (phase === 'waiting') transitions.push({ sessionId, state: 'waiting' })
  }
  return transitions
}

/**
 * Number of Sessions that finished while not shown and were not seen yet.
 * @param snapshot - status snapshot.
 * @returns the app badge count.
 */
export function unseenCompletionCount(snapshot: SessionStatusSnapshot): number {
  let count = 0
  for (const status of snapshot.values()) if (status.completionUnread) count++
  return count
}

/** Watch one status source and notify its transitions; see the module doc. */
export class CompletionWatcher {
  private previous: SessionStatusSnapshot
  private readonly pending = new Map<SessionId, CompletionState>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private unseen: number
  private readonly unsubscribe: () => void

  /**
   * @param source - unified Session status source.
   * @param options - policy and presentation.
   */
  constructor(
    private readonly source: HostObservable<SessionStatusSnapshot>,
    private readonly options: CompletionWatchOptions,
  ) {
    this.previous = source.getSnapshot()
    this.unseen = unseenCompletionCount(this.previous)
    options.badge?.(this.unseen)
    this.unsubscribe = source.subscribe(() => { this.observe() })
  }

  /** Stop watching and drop pending transitions. */
  dispose(): void {
    this.unsubscribe()
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
    this.pending.clear()
  }

  private observe(): void {
    const next = this.source.getSnapshot()
    const previous = this.previous
    this.previous = next
    const unseen = unseenCompletionCount(next)
    if (unseen !== this.unseen) {
      this.unseen = unseen
      this.options.badge?.(unseen)
    }
    for (const sessionId of [...this.pending.keys()]) {
      if (phaseOf(next.get(sessionId)) === 'running') this.pending.delete(sessionId)
    }
    for (const transition of completionTransitions(previous, next)) {
      if (this.options.silenced(transition.sessionId)) continue
      this.options.observed?.(transition)
      if (!this.options.enabled() || this.options.windowFocused()) continue
      this.pending.delete(transition.sessionId)
      this.pending.set(transition.sessionId, transition.state)
    }
    if (this.pending.size === 0) {
      if (this.timer !== undefined) clearTimeout(this.timer)
      this.timer = undefined
      return
    }
    this.timer ??= setTimeout(() => { this.flush() }, this.options.coalesceMs ?? COMPLETION_COALESCE_MS)
  }

  private flush(): void {
    this.timer = undefined
    const entries = [...this.pending]
    this.pending.clear()
    const shown = entries.filter(([sessionId]) => !this.options.silenced(sessionId))
    const [first] = shown
    if (first === undefined || !this.options.enabled() || this.options.windowFocused()) return
    const labels = this.options.labels()
    const [sessionId, state] = first
    const stateLabel = (value: CompletionState): string => value === 'finished' ? labels.finished : labels.waiting
    const notification: CompletionNotification = shown.length === 1
      ? {
        title: this.options.title(sessionId),
        body: stateLabel(state),
        sessionIds: [sessionId],
        state,
        sound: this.options.sound(),
        activate: () => { this.options.activate(sessionId) },
      }
      : {
        title: labels.many(shown.length, shown.every(([, value]) => value === 'waiting') ? 'waiting' : 'finished'),
        body: shown.map(([id]) => this.options.title(id)).join(', '),
        sessionIds: shown.map(([id]) => id),
        state,
        sound: this.options.sound(),
        activate: () => { this.options.activate(sessionId) },
      }
    this.options.show(notification)
  }
}
