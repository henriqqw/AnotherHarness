/**
 * Prompt fan-out (spec session/0004): one prompt sent to two to four models,
 * each in its own Session, and the per-member results a compare view reads.
 *
 * The fan-out is a client orchestration over existing Host operations: create
 * or fork, `session.selectModel` (which logs `model/selection`), and the
 * ordinary prompt. Nothing here reaches a model except that logged prompt.
 * Groups are remembered in browser storage so the compare view finds its
 * members after a reload in the same browser.
 */
import { createSnapshotStore, type SnapshotStore } from '@squidharness/squid-client-store'
import type { ModelSelection } from '@squidharness/squid-api-session-controller/types'
import type { SessionEventLikeEntry } from '@squidharness/squid-api-session-controller/client'
import type { SessionId } from '@squidharness/squid-session/types'

/** Fewest models one fan-out sends to. */
export const FAN_OUT_MIN_MODELS = 2
/** Most models one fan-out sends to. */
export const FAN_OUT_MAX_MODELS = 4
/** Browser storage key of the remembered fan-out groups. */
export const FAN_OUT_STORAGE_KEY = 'squid.fanout.groups.v1'
/** Remembered groups; older ones are forgotten first. */
export const FAN_OUT_GROUP_LIMIT = 20

/** One chosen model with the name the picker showed for it. */
export interface FanOutChoice {
  readonly model: ModelSelection
  readonly label: string
}

/** The step of a member's setup that failed. */
export type FanOutFailureStage = 'session' | 'model' | 'prompt'

/** One member of a fan-out: its model, its Session once created, and the setup failure if any. */
export interface FanOutMember extends FanOutChoice {
  readonly sessionId?: SessionId
  readonly failure?: { readonly stage: FanOutFailureStage; readonly message: string }
}

/** One fan-out: the prompt, where it came from, and its members in picker order. */
export interface FanOutGroup {
  /** Browser-minted group id. */
  readonly id: string
  /** The Session whose composer sent the fan-out. */
  readonly sourceId: SessionId
  readonly prompt: string
  /** Epoch milliseconds when the fan-out was sent. */
  readonly createdAt: number
  /** Whether members were forked from the source's last completed turn (otherwise created blank). */
  readonly forked: boolean
  readonly members: readonly FanOutMember[]
}

/** The Host operations a fan-out composes; each rejects with the Host's refusal. */
export interface FanOutOperations {
  /** @returns a new blank Session in the source's Workspace. */
  create(): Promise<SessionId>
  /** @returns a new Session forked from the source's last completed turn. */
  fork(): Promise<SessionId>
  /**
   * Select a member's model; the Host logs the choice as `model/selection`.
   * @param sessionId - the member.
   * @param model - the chosen model.
   */
  selectModel(sessionId: SessionId, model: ModelSelection): Promise<void>
  /**
   * Send the prompt as an ordinary user message.
   * @param sessionId - the member.
   * @param text - the prompt.
   */
  prompt(sessionId: SessionId, text: string): Promise<void>
  /** @param sessionId - a member to open as a tab. */
  open(sessionId: SessionId): void
}

/** What one fan-out sends. */
export interface FanOutRequest {
  readonly id: string
  readonly sourceId: SessionId
  /** Whether the source conversation has no completed turn; members are then created blank. */
  readonly blank: boolean
  readonly prompt: string
  readonly choices: readonly FanOutChoice[]
  readonly now: number
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Whether a picker selection can be sent.
 * @param count - chosen models.
 * @returns true for two to four models.
 */
export function canFanOut(count: number): boolean {
  return count >= FAN_OUT_MIN_MODELS && count <= FAN_OUT_MAX_MODELS
}

/**
 * Send one prompt to every chosen model, each in its own Session: create or
 * fork, select the model, send the prompt. Members are set up concurrently
 * and independently, so one failure never stops the others; each member that
 * got a Session opens as a tab, in picker order.
 * @param operations - the Host operations.
 * @param request - the prompt, the source, and the chosen models.
 * @returns the group with every member's Session or failure.
 * @throws {RangeError} when fewer than two or more than four models are chosen.
 */
export async function runFanOut(operations: FanOutOperations, request: FanOutRequest): Promise<FanOutGroup> {
  if (!canFanOut(request.choices.length)) {
    throw new RangeError(`fan-out needs ${FAN_OUT_MIN_MODELS}-${FAN_OUT_MAX_MODELS} models, got ${request.choices.length}`)
  }
  const members = await Promise.all(request.choices.map(async (choice): Promise<FanOutMember> => {
    let sessionId: SessionId
    try {
      sessionId = request.blank ? await operations.create() : await operations.fork()
    } catch (error) {
      return { ...choice, failure: { stage: 'session', message: messageOf(error) } }
    }
    try {
      await operations.selectModel(sessionId, choice.model)
    } catch (error) {
      return { ...choice, sessionId, failure: { stage: 'model', message: messageOf(error) } }
    }
    try {
      await operations.prompt(sessionId, request.prompt)
    } catch (error) {
      return { ...choice, sessionId, failure: { stage: 'prompt', message: messageOf(error) } }
    }
    return { ...choice, sessionId }
  }))
  for (const member of members) {
    if (member.sessionId !== undefined) operations.open(member.sessionId)
  }
  return {
    id: request.id, sourceId: request.sourceId, prompt: request.prompt, createdAt: request.now,
    forked: !request.blank, members,
  }
}

/** A member's outcome as the compare view shows it. */
export interface FanOutMemberResult {
  /** `pending` until the prompt is logged, `running` until its turn ends. */
  readonly status: 'pending' | 'running' | 'done' | 'failed'
  /** The final reply's text; empty until one arrives. */
  readonly reply: string
  /** Milliseconds from the turn's start to its end. */
  readonly durationMs?: number
  /** Tokens summed over the turn's model calls, when the provider reported them. */
  readonly usage?: { readonly input: number; readonly output: number }
  /** Why the turn ended without completing. */
  readonly error?: string
}

/** A member whose events are not loaded yet. */
export const PENDING_RESULT: FanOutMemberResult = { status: 'pending', reply: '' }

function promptText(content: readonly { type: string; text?: string }[]): string {
  return content.flatMap(block => block.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('')
}

/**
 * Read one member's fan-out turn from its loaded Session events: the turn
 * whose user message is the fan-out prompt, its final reply, its duration,
 * and its token usage.
 * @param entries - the member's loaded event window.
 * @param prompt - the fan-out prompt.
 * @returns the member's result.
 */
export function memberResult(entries: readonly SessionEventLikeEntry[], prompt: string): FanOutMemberResult {
  const events = entries.flatMap(entry => entry.type === 'event' ? [entry.event] : [])
  const asked = events.findLastIndex(event => event.type === 'user/message'
    && event.data.source.kind === 'user' && promptText(event.data.content) === prompt)
  if (asked === -1) return PENDING_RESULT
  const start = events.slice(0, asked).findLast(event => event.type === 'turn/start')
  if (start?.type !== 'turn/start') return PENDING_RESULT
  const turn = start.data.turn
  let reply = ''
  let usage: { input: number; output: number } | undefined
  for (const event of events.slice(asked + 1)) {
    if (event.type === 'assistant/message' && event.data.turn === turn) {
      const text = promptText(event.data.message.content)
      if (text !== '') reply = text
      if (event.data.usage !== undefined) {
        usage = {
          input: (usage?.input ?? 0) + event.data.usage.inputTokens,
          output: (usage?.output ?? 0) + event.data.usage.outputTokens,
        }
      }
    }
    if (event.type === 'turn/end' && event.data.turn === turn) {
      const reason = event.data.reason
      const durationMs = Math.max(0, event.time - start.time)
      const failed = reason.kind !== 'completed' && reason.kind !== 'max-tokens'
      return {
        status: failed ? 'failed' : 'done', reply, durationMs,
        ...usage === undefined ? {} : { usage },
        ...failed ? { error: reason.kind === 'error' ? reason.error.message : reason.kind } : {},
      }
    }
  }
  return { status: 'running', reply, ...usage === undefined ? {} : { usage } }
}

function isSelection(value: unknown): value is ModelSelection {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v['provider'] === 'string' && typeof v['model'] === 'string'
    && (v['reasoningEffort'] === undefined || typeof v['reasoningEffort'] === 'string')
}

function isMember(value: unknown): value is FanOutMember {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  const failure = v['failure'] as Record<string, unknown> | undefined
  return isSelection(v['model']) && typeof v['label'] === 'string'
    && (v['sessionId'] === undefined || typeof v['sessionId'] === 'string')
    && (failure === undefined || (typeof failure === 'object'
      && (failure['stage'] === 'session' || failure['stage'] === 'model' || failure['stage'] === 'prompt')
      && typeof failure['message'] === 'string'))
}

function isGroup(value: unknown): value is FanOutGroup {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v['id'] === 'string' && typeof v['sourceId'] === 'string' && typeof v['prompt'] === 'string'
    && Number.isFinite(v['createdAt']) && typeof v['forked'] === 'boolean'
    && Array.isArray(v['members']) && v['members'].every(isMember)
}

/**
 * Parse remembered groups, dropping malformed ones.
 * @param raw - the stored JSON, or null when nothing is stored.
 * @returns the valid groups, oldest first.
 */
export function parseStoredGroups(raw: string | null): readonly FanOutGroup[] {
  if (raw === null) return []
  let stored: unknown
  try {
    stored = JSON.parse(raw)
  } catch (_error: unknown) {
    // Malformed storage holds no usable groups.
    return []
  }
  return Array.isArray(stored) ? stored.filter(isGroup).slice(-FAN_OUT_GROUP_LIMIT) : []
}

/** The two browser-storage calls the group record uses. */
export interface FanOutStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** Remembered fan-out groups, mirrored to browser storage. */
export class FanOutGroups {
  /** Groups oldest first. */
  readonly state: SnapshotStore<readonly FanOutGroup[]>

  /** @param storage - browser storage, or undefined where none exists; groups then last for the page. */
  constructor(private readonly storage: FanOutStorage | undefined) {
    let initial: readonly FanOutGroup[] = []
    try {
      initial = parseStoredGroups(storage?.getItem(FAN_OUT_STORAGE_KEY) ?? null)
    } catch (_error: unknown) {
      // Blocked storage leaves the groups page-local.
    }
    this.state = createSnapshotStore(initial)
  }

  /** @param group - a sent group to remember. */
  record(group: FanOutGroup): void {
    const next = [...this.state.getSnapshot().filter(entry => entry.id !== group.id), group].slice(-FAN_OUT_GROUP_LIMIT)
    this.state.set(next)
    try {
      this.storage?.setItem(FAN_OUT_STORAGE_KEY, JSON.stringify(next))
    } catch (_error: unknown) {
      // A full or blocked storage keeps the group for this page only.
    }
  }
}

/**
 * The latest group a Session belongs to, as the source or as a member.
 * @param groups - remembered groups, oldest first.
 * @param sessionId - the Session.
 * @returns the group, or undefined.
 */
export function groupOf(groups: readonly FanOutGroup[], sessionId: SessionId): FanOutGroup | undefined {
  return groups.findLast(group => group.sourceId === sessionId || group.members.some(member => member.sessionId === sessionId))
}
