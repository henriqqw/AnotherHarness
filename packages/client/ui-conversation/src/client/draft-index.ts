/**
 * Read-only index of the Sessions that hold an unsent composer draft
 * (specs/client/0010). It is derived from the per-Session draft store: seeded
 * from the drafts already persisted in this browser and updated by every
 * persisted write. Only each draft's first line leaves this package, for the
 * sidebar hover card.
 */

import { createSnapshotStore, type ObservableSnapshot, type SnapshotStore } from '@squidharness/squid-client-store'
import type { SessionId } from '@squidharness/squid-session/types'
import type { DraftSnapshot } from './contract/draft-editor.ts'
import { CONVERSATION_STORE_KEY, readConversationDraft } from './stores.ts'

/** Longest first line the index carries. */
const FIRST_LINE_MAX = 120

/** First line of each Session's unsent draft, by Session id. */
export type SessionDraftLines = Readonly<Record<string, string>>

/**
 * First non-blank line of a draft, trimmed and shortened.
 * @param text - draft text.
 * @returns the line, or undefined for a whitespace-only draft (which does not count).
 */
export function draftFirstLine(text: string): string | undefined {
  const line = text.split(/\r?\n/).map(part => part.trim()).find(part => part !== '')
  if (line === undefined) return undefined
  return line.length > FIRST_LINE_MAX ? `${line.slice(0, FIRST_LINE_MAX - 1)}…` : line
}

/** Owns the observable draft index. */
export class DraftIndex {
  private readonly store: SnapshotStore<SessionDraftLines>

  constructor() {
    this.store = createSnapshotStore<SessionDraftLines>(seed())
  }

  /** The read-only observable other plugins bind as a hook. */
  get source(): ObservableSnapshot<SessionDraftLines> {
    return this.store
  }

  /**
   * Record one Session's persisted draft; an empty or whitespace-only draft removes it.
   * @param sessionId - Session whose draft was written.
   * @param draft - the written draft.
   */
  record(sessionId: SessionId, draft: DraftSnapshot): void {
    const current = this.store.getSnapshot()
    const line = draftFirstLine(draft.text)
    if (current[sessionId] === line) return
    if (line === undefined) {
      this.store.set(Object.fromEntries(Object.entries(current).filter(([id]) => id !== sessionId)))
      return
    }
    this.store.set({ ...current, [sessionId]: line })
  }
}

/** Read the drafts this browser already persisted; storage that is absent or unreadable seeds nothing. */
function seed(): SessionDraftLines {
  if (typeof localStorage === 'undefined') return {}
  const storage = localStorage
  const prefix = `${CONVERSATION_STORE_KEY}.`
  const lines: Record<string, string> = {}
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key?.startsWith(prefix) !== true) continue
    const sessionId = key.slice(prefix.length) as SessionId
    const line = draftFirstLine(readConversationDraft(sessionId).text)
    if (line !== undefined) lines[sessionId] = line
  }
  return lines
}
