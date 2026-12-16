/**
 * Local usage dashboard Host service: registers the host-only `usageLedger`
 * projection unit and serves the `usage` Remote namespace, which aggregates
 * every local Session's ledger without network access. Live Sessions read
 * their registry cell, stored Sessions their projection-cache row, and
 * Sessions without a stored row are indexed in the background.
 *
 * @module @squidharness/squid-session-usage
 */

import { Context } from '@squidharness/cordis'
import z from '@squidharness/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@squidharness/squid-typert-protocol'
import type { Session, SessionEvent, SessionHeader, SessionId, SessionLogOffset } from '@squidharness/squid-session'
// Type-only: activates the ctx.sessionProjections, ctx.sessionProjectionCache, and ctx.sessionQuery declarations.
import type {} from '@squidharness/squid-session-projection'
import type {} from '@squidharness/squid-session-projection-cache'
import type { SessionRecord } from '@squidharness/squid-session-query'
// Type-only: merges the `compaction/end` event and the `api-session/deleted` Host event.
import type {} from '@squidharness/squid-compaction/types'
import type {} from '@squidharness/squid-api-session-controller/types'
import { applyUsageLedger, usageLedgerProjectionDefinition } from './ledger.ts'
import type { UsageLedgerRow, UsageLedgerState } from './ledger.ts'
import { aggregateUsage, LocalDays } from './summary.ts'
import type { UsageAggregate } from './summary.ts'
import type { UsagePeriod, UsageSummary, UsageSummaryRequest } from './types.ts'

export type * from './types.ts'

/** Plugin config. */
export interface Config {
  /** Stored Sessions read at once while indexing. */
  backfillConcurrency: number
  /** Heatmap length in local days; a multiple of 7. */
  heatmapDays: number
}

export const Config: z<Config> = z.object({
  backfillConcurrency: z.natural().min(1).max(16).default(2)
    .description('Stored Sessions read at once while indexing usage.'),
  heatmapDays: z.natural().min(7).max(371).step(7).default(84)
    .description('Heatmap length in local days; a multiple of 7.'),
})

/** One Session's ledger rows as the summary last read them. */
interface IndexedLedger {
  /** Identity witness: a recreated id under another lifecycle reads as unindexed. */
  readonly createdAt: number
  readonly rows: Readonly<Record<string, UsageLedgerRow>>
}

/** The memoized aggregate and the ledger references it was computed from. */
interface Memo {
  readonly key: string
  readonly sources: readonly unknown[]
  readonly aggregate: UsageAggregate
}

/**
 * The `usage` Remote service. Indexing starts with the first summary; nothing
 * is read at boot. Every read is local: Session logs and the projection cache.
 */
export class UsageService extends TypertRemoteService {
  static inject = ['sessionProjections', 'sessionProjectionCache', 'sessionQuery', 'sessions']

  static Config: z<Config> = Config

  /** Ledgers folded by indexing, by Session id. */
  private readonly indexed = new Map<SessionId, IndexedLedger>()
  /** Sessions whose log could not be read, with the lifecycle that failed. */
  private readonly failed = new Map<SessionId, number>()
  /** Stored Sessions waiting for indexing, with the header the listing saw. */
  private readonly queue = new Map<SessionId, SessionHeader>()
  private readonly reading = new Set<SessionId>()
  /** The ledger each live Session had when `usage/updated` was last emitted for it. */
  private readonly published = new WeakMap<Session, UsageLedgerState>()
  private readonly abort = new AbortController()
  private memo: Memo | undefined

  /**
   * @param ctx - Host services owning projections, the projection cache, and Session queries.
   * @param config - Validated indexing and heatmap configuration.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'usage')
    ctx.sessionProjections.register(usageLedgerProjectionDefinition)
    ctx.on('session/event', (session: Session, event: SessionEvent) => {
      if (event.type === 'turn/start' || (event.type === 'compaction/start' && event.data.turn === null)) {
        this.published.set(session, this.ledgerOf(session))
      } else if (event.type === 'turn/end' || (event.type === 'compaction/end' && event.data.turn === null)) {
        this.publishLive(session)
      }
    })
    // The projection cache writes this final cut asynchronously; keeping it
    // here means the next summary does not read the row it replaces.
    ctx.on('session/disposed', (session: Session) => {
      this.indexed.set(session.id, { createdAt: session.header.createdAt, rows: this.ledgerOf(session).rows })
    })
    ctx.on('api-session/deleted', (sessionId: SessionId) => {
      this.indexed.delete(sessionId)
      this.failed.delete(sessionId)
      this.queue.delete(sessionId)
      this.updated()
    })
    ctx.effect(() => () => { this.abort.abort() }, 'usage: stop indexing')
  }

  /**
   * Aggregate usage across every local Session for one time zone and instant.
   * Returns without waiting for Sessions that have no usage index yet; they
   * are counted as pending and indexed in the background.
   * @param request - IANA time zone, the client's current epoch milliseconds, and the optional period.
   * @param signal - cancellation for the Session listing.
   * @returns totals, period totals and model rows, heatmap, streaks, and index coverage.
   * @throws RemoteError `gateway/bad-request` for an invalid zone, instant, or period, `gateway/cancelled` on abort.
   */
  @Remote('summary')
  async summary(request: UsageSummaryRequest, signal: AbortSignal): Promise<UsageSummary> {
    const days = localDaysOf(request)
    const period = periodOf(request)
    const records = await this.listSessions(signal)
    const sources: Readonly<Record<string, UsageLedgerRow>>[] = []
    let pending = 0
    let failed = 0
    const listed = new Set<SessionId>()
    for (const { header } of records) {
      listed.add(header.id)
      const rows = this.rowsOf(header)
      if (rows !== undefined) {
        sources.push(rows)
      } else if (this.failed.get(header.id) === header.createdAt) {
        failed += 1
      } else {
        pending += 1
        if (!this.reading.has(header.id)) this.queue.set(header.id, header)
      }
    }
    for (const id of this.indexed.keys()) if (!listed.has(id)) this.indexed.delete(id)
    this.drain()
    return {
      ...this.aggregate(sources, days, request, period),
      index: { sessions: records.length, pending, failed },
    }
  }

  private async listSessions(signal: AbortSignal): Promise<SessionRecord[]> {
    try {
      signal.throwIfAborted()
      const records = await this.ctx.sessionQuery.listSessions(signal)
      signal.throwIfAborted()
      return records
    } catch (error) {
      if (signal.aborted) throw new RemoteError('gateway/cancelled', 'usage summary was aborted', {})
      throw error
    }
  }

  /** The zero-I/O ledger read of one listed Session, or undefined when it has no index yet. */
  private rowsOf(header: SessionHeader): Readonly<Record<string, UsageLedgerRow>> | undefined {
    const live = this.ctx.sessions.get(header.id)
    if (live !== undefined) return this.ledgerOf(live).rows
    const indexed = this.indexed.get(header.id)
    if (indexed?.createdAt === header.createdAt) return indexed.rows
    const cached = this.ctx.sessionProjectionCache.cachedState(header, 'usageLedger')
    if (cached === undefined) return undefined
    this.indexed.set(header.id, { createdAt: header.createdAt, rows: cached.rows })
    return cached.rows
  }

  /** A live Session's current ledger; this service registered the unit, so the key is present. */
  private ledgerOf(session: Session): UsageLedgerState {
    return this.ctx.sessionProjections.stateOf(session, 'usageLedger') as UsageLedgerState
  }

  private aggregate(
    sources: readonly Readonly<Record<string, UsageLedgerRow>>[],
    days: LocalDays,
    request: UsageSummaryRequest,
    period: UsagePeriod,
  ): UsageAggregate {
    const key = `${request.timeZone}\0${days.dateOf(request.asOf)}\0${period}`
    const memo = this.memo
    if (memo?.key === key && memo.sources.length === sources.length && memo.sources.every((source, index) => source === sources[index])) {
      return memo.aggregate
    }
    const aggregate = aggregateUsage(sources, days, request.asOf, this.config.heatmapDays, period)
    this.memo = { key, sources, aggregate }
    return aggregate
  }

  /** Start indexing workers up to the configured concurrency. */
  private drain(): void {
    while (this.reading.size < this.config.backfillConcurrency && !this.abort.signal.aborted) {
      const next = this.queue.entries().next()
      if (next.done === true) return
      const [id, header] = next.value
      this.queue.delete(id)
      this.reading.add(id)
      void this.index(id, header).finally(() => {
        this.reading.delete(id)
        this.drain()
      })
    }
  }

  /** Fold one stored Session's ledger from its log and refresh its stored record. */
  private async index(id: SessionId, header: SessionHeader): Promise<void> {
    const signal = this.abort.signal
    try {
      const observation = await this.ctx.sessionQuery.observeSession(id, { signal, projectionMode: 'none' })
      try {
        let state = usageLedgerProjectionDefinition.init(observation.header, observation.inheritedEventCount)
        for (const event of observation.events) state = applyUsageLedger(state, event)
        this.indexed.set(id, { createdAt: observation.header.createdAt, rows: state.rows })
        this.failed.delete(id)
        this.writeBack(observation.header, observation.inheritedEventCount, observation.events)
      } finally {
        observation[Symbol.dispose]()
      }
    } catch (error) {
      if (signal.aborted) return
      this.ctx.logger.warn(`usage: indexing session "${id}" failed: ${String(error)}`)
      this.failed.set(id, header.createdAt)
    }
    this.updated()
  }

  /** Store the folded rows so the next read after a restart is zero-I/O; a failure costs a later re-read. */
  private writeBack(header: SessionHeader, inheritedEventCount: SessionLogOffset, events: readonly SessionEvent[]): void {
    try {
      this.ctx.sessionProjectionCache.coldSnapshot(header, inheritedEventCount, events)
    } catch (error) {
      this.ctx.logger.warn(`usage: storing the usage index of session "${header.id}" failed: ${String(error)}`)
    }
  }

  /** Emit `usage/updated` when a live Session's ledger changed since its last emission. */
  private publishLive(session: Session): void {
    const state = this.ledgerOf(session)
    if (this.published.get(session) === state) return
    this.published.set(session, state)
    this.updated()
  }

  private updated(): void {
    this.ctx.emit('usage/updated')
  }
}

/**
 * Validate a summary request at the Remote boundary.
 * @param request - the wire request.
 * @returns the zone's local-date reader.
 * @throws RemoteError `gateway/bad-request` for an unknown zone or an invalid instant.
 */
function localDaysOf(request: UsageSummaryRequest): LocalDays {
  if (typeof request.timeZone !== 'string' || !Number.isSafeInteger(request.asOf) || request.asOf < 0) {
    throw new RemoteError('gateway/bad-request', 'usage.summary needs an IANA timeZone and a non-negative integer asOf', {})
  }
  try {
    return new LocalDays(request.timeZone)
  } catch {
    // Intl rejects an unknown zone with a RangeError; the request is the cause.
    throw new RemoteError('gateway/bad-request', `usage.summary: unknown time zone ${JSON.stringify(request.timeZone)}`, {})
  }
}

/** Periods a summary request may name. */
const PERIODS: ReadonlySet<unknown> = new Set<UsagePeriod>(['7d', '30d', '84d', 'all'])

/**
 * Validate a summary request's period at the Remote boundary.
 * @param request - the wire request.
 * @returns the requested period, `'84d'` when absent.
 * @throws RemoteError `gateway/bad-request` for an unknown period.
 */
function periodOf(request: UsageSummaryRequest): UsagePeriod {
  if (request.period === undefined) return '84d'
  if (!PERIODS.has(request.period)) {
    throw new RemoteError('gateway/bad-request', `usage.summary: unknown period ${JSON.stringify(request.period)}`, {})
  }
  return request.period
}

export default UsageService
