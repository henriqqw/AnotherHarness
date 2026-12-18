/**
 * View state that outlives one body: the list/tree choice and commit drafts,
 * kept in browser storage like the Session composer's draft, and the change
 * count each Source Control tab shows on its chip, which the body knows and
 * the chip title reads.
 */
import { useSyncExternalStore } from 'react'
import type { ScmViewMode } from './model.ts'

/** Browser storage key of the list/tree choice. */
const MODE_KEY = 'squid.sourceControl.viewMode'
/** Storage key of whether the Graph section is open. */
const GRAPH_KEY = 'squid.sourceControl.graphOpen'
/** Browser storage key prefix of a repository's commit draft. */
const DRAFT_PREFIX = 'squid.sourceControl.draft:'

/** A value the view and other components read and write together. */
export interface SharedValue<T> {
  readonly get: () => T
  readonly set: (value: T) => void
  readonly subscribe: (listener: () => void) => () => void
}

/**
 * Read browser storage, tolerating runs without it (node tests, privacy modes).
 * @param key - storage key.
 * @returns the stored text, or undefined.
 */
function readStored(key: string): string | undefined {
  try {
    return globalThis.localStorage.getItem(key) ?? undefined
  } catch {
    return undefined
  }
}

/**
 * Write browser storage; an empty value removes the key.
 * @param key - storage key.
 * @param value - text to keep.
 */
function writeStored(key: string, value: string): void {
  try {
    if (value === '') globalThis.localStorage.removeItem(key)
    else globalThis.localStorage.setItem(key, value)
  } catch {
    // Storage full or unavailable: the value lives for this page only.
  }
}

/**
 * A value shared in memory, optionally mirrored to browser storage.
 * @param initial - the value before any write.
 * @param persist - the storage key and codec, when the value survives reloads.
 * @param persist.key - storage key.
 * @param persist.decode - parse stored text, undefined when it is not valid.
 * @param persist.encode - text to store.
 * @returns the shared value.
 */
export function sharedValue<T>(initial: T, persist?: {
  readonly key: string
  readonly decode: (text: string) => T | undefined
  readonly encode: (value: T) => string
}): SharedValue<T> {
  const stored = persist === undefined ? undefined : readStored(persist.key)
  let value = stored === undefined || persist === undefined ? initial : persist.decode(stored) ?? initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set: (next) => {
      if (Object.is(next, value)) return
      value = next
      if (persist !== undefined) writeStored(persist.key, persist.encode(next))
      for (const listener of [...listeners]) listener()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

/**
 * Subscribe a component to a shared value.
 * @param shared - the value.
 * @returns its current value.
 */
export function useShared<T>(shared: SharedValue<T>): T {
  return useSyncExternalStore(shared.subscribe, shared.get, shared.get)
}

/** The list/tree choice, shared by every Source Control tab. */
export const viewMode: SharedValue<ScmViewMode> = sharedValue<ScmViewMode>('list', {
  key: MODE_KEY,
  decode: text => text === 'tree' || text === 'list' ? text : undefined,
  encode: mode => mode,
})

/** Whether the Graph section is open, shared by every Source Control tab; closed until the user opens it. */
export const graphOpen: SharedValue<boolean> = sharedValue<boolean>(false, {
  key: GRAPH_KEY,
  decode: text => text === 'open' ? true : text === 'closed' ? false : undefined,
  encode: open => open ? 'open' : 'closed',
})

const drafts = new Map<string, SharedValue<string>>()

/**
 * A repository's commit draft, kept across tab switches and reloads.
 * @param root - the repository root as the Host reports it.
 * @returns the draft.
 */
export function draftOf(root: string): SharedValue<string> {
  let draft = drafts.get(root)
  if (draft === undefined) {
    draft = sharedValue('', { key: `${DRAFT_PREFIX}${root}`, decode: text => text, encode: text => text })
    drafts.set(root, draft)
  }
  return draft
}

const counts = new Map<string, SharedValue<number>>()

/**
 * The change count a tab's chip shows, published by its body.
 * @param tabId - the tab.
 * @returns the count, zero until the body publishes one.
 */
export function chipCountOf(tabId: string): SharedValue<number> {
  let count = counts.get(tabId)
  if (count === undefined) {
    count = sharedValue(0)
    counts.set(tabId, count)
  }
  return count
}

/**
 * Forget a closed tab's count.
 * @param tabId - the tab.
 */
export function forgetChipCount(tabId: string): void {
  counts.delete(tabId)
}
