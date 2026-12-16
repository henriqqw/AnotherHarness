/**
 * The host-only `usageLedger` projection unit: a pure fold of one Session's
 * usage-bearing settlements into rows keyed by UTC hour, kind, provider, and
 * model. Events before the fork-inherited cut are counted by the parent, so
 * only route and step tracking read them.
 *
 * @module @squidharness/squid-session-usage/ledger
 */

import { z } from 'zod'
import { assistantStreamFirstTokenTime, lastAssistantStreamChunk } from '@squidharness/squid-llm'
import type { TokenUsage } from '@squidharness/squid-llm'
// Type-only: merges the `llm/retry-started` and `compaction/summary` events into SessionEventMap.
import type {} from '@squidharness/squid-llm-retry/types'
import type {} from '@squidharness/squid-compaction/types'
import type { SessionEvent } from '@squidharness/squid-session'
import type { ProjectionDefinition } from '@squidharness/squid-session-projection'
import { normalizeAttemptUsage } from '@squidharness/squid-token-meter/client'
import type { AttemptUsage } from '@squidharness/squid-token-meter/client'
import type { UsageKind, UsageTotals } from './types.ts'

const HOUR_MS = 3_600_000

/** One row of the ledger: counters of one UTC hour, kind, and route. */
export interface UsageLedgerRow extends UsageTotals {
  /** `floor(epoch ms / 3_600_000)` of the settling event. */
  hour: number
  kind: UsageKind
  provider?: string
  model?: string
}

/** Provider and model of a settlement. */
interface Route {
  provider: string
  model: string
}

/** The latest settlement of the open replacement slot. */
interface Settlement {
  turn: number
  step: number
  /** Row key the settlement was added to. */
  key: string
  /** Validated counts, or null when the settlement was unmeasured. */
  counts: AttemptUsage | null
}

/** The step whose first token and message are still to come. */
interface OpenStep {
  turn: number
  step: number
  startTime: number
  firstTokenTime: number | null
}

/** Plain-JSON fold state of one Session's ledger. */
export interface UsageLedgerState {
  /** Fork-inherited event count; events below it are the parent's. */
  cut: number
  /** Rows by key; a row whose counters are all 0 is removed. */
  rows: Record<string, UsageLedgerRow>
  /** Route of the latest `request/header`. */
  route: Route | null
  /** Replacement slot closed by `llm/retry-started`. */
  last: Settlement | null
  openStep: OpenStep | null
}

declare module '@squidharness/squid-session-projection/types' {
  interface SessionProjectionStateMap {
    usageLedger: UsageLedgerState
  }
}

const count = z.number().int().nonnegative()
const routeSchema = z.object({ provider: z.string(), model: z.string() }).strict()
const countsSchema = z.object({
  inputTokens: count,
  outputTokens: count,
  totalTokens: count,
  cacheReadTokens: count.optional(),
  cacheWriteTokens: count.optional(),
  reasoningTokens: count.optional(),
}).strict()

const rowSchema = z.object({
  hour: z.number().int(),
  kind: z.enum(['chat', 'compaction']),
  provider: z.string().optional(),
  model: z.string().optional(),
  requests: count,
  unmeasured: count,
  inputTokens: count,
  outputTokens: count,
  totalTokens: count,
  cacheReadTokens: count,
  cacheWriteTokens: count,
  reasoningTokens: count,
  reasoningRequests: count,
  ttftMs: z.number().nonnegative(),
  ttftSteps: count,
  decodeMs: z.number().nonnegative(),
  decodeTokens: count,
}).strict()

const usageLedgerStateSchema: z.ZodType<UsageLedgerState> = z.object({
  cut: count,
  rows: z.record(z.string(), rowSchema),
  route: routeSchema.nullable(),
  last: z.object({
    turn: count,
    step: count,
    key: z.string(),
    counts: countsSchema.nullable(),
  }).strict().nullable(),
  openStep: z.object({
    turn: count,
    step: count,
    startTime: z.number(),
    firstTokenTime: z.number().nullable(),
  }).strict().nullable(),
}).strict() as z.ZodType<UsageLedgerState>

/**
 * Zero counters.
 * @returns a fresh totals record with every counter at 0.
 */
export function emptyTotals(): UsageTotals {
  return {
    requests: 0,
    unmeasured: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    reasoningRequests: 0,
    ttftMs: 0,
    ttftSteps: 0,
    decodeMs: 0,
    decodeTokens: 0,
  }
}

/** Counter names of {@link UsageTotals}, in declaration order. */
export const TOTAL_FIELDS = Object.keys(emptyTotals()) as (keyof UsageTotals)[]

/**
 * Add every counter of `from` into `into`.
 * @param into - the mutable accumulator.
 * @param from - counters to add.
 */
export function addTotals(into: UsageTotals, from: UsageTotals): void {
  for (const field of TOTAL_FIELDS) into[field] += from[field]
}

function rowKey(hour: number, kind: UsageKind, route: Route | undefined): string {
  return JSON.stringify([hour, kind, route?.provider ?? null, route?.model ?? null])
}

/** An empty row for a key that {@link rowKey} produced. */
function rowOfKey(key: string): UsageLedgerRow {
  const [hour, kind, provider, model] = JSON.parse(key) as [number, UsageKind, string | null, string | null]
  return { hour, kind, ...provider === null || model === null ? {} : { provider, model }, ...emptyTotals() }
}

/** Signed contribution of one settlement to its row. */
function contribution(counts: AttemptUsage | null, sign: 1 | -1): Partial<UsageTotals> {
  if (counts === null) return { unmeasured: sign }
  const reasoning = counts.reasoningTokens === undefined
    ? {}
    : { reasoningTokens: sign * counts.reasoningTokens, reasoningRequests: sign }
  return {
    requests: sign,
    inputTokens: sign * counts.inputTokens,
    outputTokens: sign * counts.outputTokens,
    totalTokens: sign * counts.totalTokens,
    cacheReadTokens: sign * (counts.cacheReadTokens ?? 0),
    cacheWriteTokens: sign * (counts.cacheWriteTokens ?? 0),
    ...reasoning,
  }
}

/**
 * Copy-on-write row edits for one `apply` step that changes rows: the row
 * table is copied once, and each touched row is copied once.
 */
class RowEditor {
  private readonly rows: Map<string, UsageLedgerRow>
  private readonly copied = new Set<string>()

  constructor(source: Record<string, UsageLedgerRow>) {
    this.rows = new Map(Object.entries(source))
  }

  add(key: string, delta: Partial<UsageTotals>): void {
    let row = this.rows.get(key)
    if (row === undefined) {
      row = rowOfKey(key)
      this.copied.add(key)
    } else if (!this.copied.has(key)) {
      row = { ...row }
      this.copied.add(key)
    }
    for (const [field, value] of Object.entries(delta) as [keyof UsageTotals, number][]) row[field] += value
    if (TOTAL_FIELDS.every(field => row[field] === 0)) {
      this.rows.delete(key)
    } else {
      this.rows.set(key, row)
    }
  }

  result(): Record<string, UsageLedgerRow> {
    return Object.fromEntries(this.rows)
  }
}

function messageRoute(event: SessionEvent<'assistant/message'>): Route | undefined {
  const { provider, model } = event.data.message.source
  return provider.length > 0 && model.length > 0 ? { provider, model } : undefined
}

function sampleOf(event: SessionEvent<'assistant/message'> | SessionEvent<'assistant/attempt'>): TokenUsage | undefined {
  if (event.type === 'assistant/message' && event.data.usage !== undefined) return event.data.usage
  return lastAssistantStreamChunk(event.data.stream, 'usage')?.usage
}

function validatedCounts(sample: TokenUsage | undefined): AttemptUsage | null {
  return sample === undefined ? null : normalizeAttemptUsage(sample) ?? null
}

/** Provider-reported output tokens of an assistant message, guarded as `sessionStats` guards them. */
function reportedOutputTokens(usage: TokenUsage | undefined): number | null {
  const value = usage?.outputTokens
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

/** Settle one attempt into its row, replacing the slot's previous settlement of the same step. */
function settle(
  state: UsageLedgerState,
  editor: RowEditor,
  event: SessionEvent<'assistant/message'> | SessionEvent<'assistant/attempt'>,
  route: Route | undefined,
): Settlement {
  const { turn, step } = event.data
  const previous = state.last !== null && state.last.turn === turn && state.last.step === step
    ? state.last
    : undefined
  if (previous !== undefined) editor.add(previous.key, contribution(previous.counts, -1))
  const hour = Math.floor(event.time / HOUR_MS)
  const key = rowKey(hour, 'chat', route)
  const counts = validatedCounts(sampleOf(event))
  editor.add(key, contribution(counts, 1))
  return { turn, step, key, counts }
}

function applyMessage(state: UsageLedgerState, event: SessionEvent<'assistant/message'>): UsageLedgerState {
  const open = state.openStep
  const stepOpen = open !== null && open.turn === event.data.turn && open.step === event.data.step
  const next: UsageLedgerState = { ...state, openStep: stepOpen ? null : state.openStep }
  if (event.seq < state.cut) return stepOpen ? next : state
  const route = messageRoute(event) ?? state.route ?? undefined
  const editor = new RowEditor(state.rows)
  next.last = settle(state, editor, event, route)
  const firstToken = stepOpen ? open.firstTokenTime ?? assistantStreamFirstTokenTime(event.data.stream) ?? null : null
  if (stepOpen && firstToken !== null) {
    const outputTokens = reportedOutputTokens(event.data.usage)
    editor.add(next.last.key, {
      ttftMs: Math.max(0, firstToken - open.startTime),
      ttftSteps: 1,
      ...outputTokens === null ? {} : { decodeMs: Math.max(0, event.time - firstToken), decodeTokens: outputTokens },
    })
  }
  next.rows = editor.result()
  return next
}

function applyAttempt(state: UsageLedgerState, event: SessionEvent<'assistant/attempt'>): UsageLedgerState {
  let next = state
  const open = state.openStep
  if (open !== null && open.turn === event.data.turn && open.step === event.data.step && open.firstTokenTime === null) {
    const first = assistantStreamFirstTokenTime(event.data.stream)
    if (first !== undefined) next = { ...next, openStep: { ...open, firstTokenTime: first } }
  }
  if (event.seq < state.cut) return next
  const editor = new RowEditor(state.rows)
  const last = settle(state, editor, event, state.route ?? undefined)
  return { ...next, rows: editor.result(), last }
}

function applyCompactionSummary(state: UsageLedgerState, event: SessionEvent<'compaction/summary'>): UsageLedgerState {
  if (event.seq < state.cut || event.data.usage === undefined) return state
  const hour = Math.floor(event.time / HOUR_MS)
  const route = { provider: event.data.provider, model: event.data.model }
  const editor = new RowEditor(state.rows)
  editor.add(rowKey(hour, 'compaction', route), contribution(validatedCounts(event.data.usage), 1))
  return { ...state, rows: editor.result() }
}

/**
 * Pure transition of the ledger; uninteresting events return the same state.
 * @param state - the state covering all prior events.
 * @param event - the next committed session event.
 * @returns the next state.
 */
export function applyUsageLedger(state: UsageLedgerState, event: SessionEvent): UsageLedgerState {
  switch (event.type) {
    case 'request/header': {
      const { provider, model } = event.data.header.config
      return state.route?.provider === provider && state.route.model === model
        ? state
        : { ...state, route: { provider, model } }
    }
    case 'step/start':
      return {
        ...state,
        openStep: { turn: event.data.turn, step: event.data.step, startTime: event.time, firstTokenTime: null },
      }
    case 'llm/retry-started':
      return state.last?.turn === event.data.turn && state.last.step === event.data.step
        ? { ...state, last: null }
        : state
    case 'assistant/attempt':
      return applyAttempt(state, event)
    case 'assistant/message':
      return applyMessage(state, event)
    case 'compaction/summary':
      return applyCompactionSummary(state, event)
    case 'step/end':
      return state.openStep === null ? state : { ...state, openStep: null }
    // SessionEvent is merge-extensible; every other event leaves the ledger unchanged.
    default:
      return state
  }
}

/** The `usageLedger` unit registered on `ctx.sessionProjections` (host-only: no wire view). */
export const usageLedgerProjectionDefinition = {
  key: 'usageLedger',
  stateVersion: 1,
  stateSchema: usageLedgerStateSchema,
  init: (_header, inheritedEventCount): UsageLedgerState => ({
    cut: inheritedEventCount,
    rows: {},
    route: null,
    last: null,
    openStep: null,
  }),
  apply: applyUsageLedger,
} satisfies ProjectionDefinition<'usageLedger', UsageLedgerState>
