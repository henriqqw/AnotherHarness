/**
 * Provider health check: the `providerHealth` Remote sends one token-free
 * request per checked provider route — its model listing or key endpoint, with
 * its own credential — only when a caller asks. Nothing runs at load, on a
 * timer, or on a registry change, and results are returned to the caller only:
 * no Session event, settings write, cache, broadcast, or log carries them.
 *
 * @module @anotherharness/ah-llm-health
 */

import type { Context, Volatile } from '@anotherharness/cordis'
import z from '@anotherharness/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@anotherharness/ah-typert-protocol'
import { LlmError } from '@anotherharness/ah-llm'
import type { LlmHealthRequest, LlmProviderInfo } from '@anotherharness/ah-llm'
import { Limiter } from './limiter.ts'
import { probe } from './probe.ts'
import { fetchSiteIcon } from './site-icon.ts'
import type {
  ProviderCheck,
  ProviderCheckAllRequest,
  ProviderCheckRequest,
  ProviderCheckResult,
  SiteIcon,
  SiteIconRequest,
} from './types.ts'

export type * from './types.ts'
export { SITE_ICON_MAX_BYTES, sniffIconType } from './site-icon.ts'

declare module '@anotherharness/cordis' {
  interface Context {
    /** Explicit provider checks and site-icon fetches behind the `providerHealth` Remote. */
    providerHealth: ProviderHealthService
  }
}

/** Live check configuration; both fields apply to the next check without a remount. */
export interface Config {
  /** Checks in flight at once across every call, 1–16. */
  concurrency: Volatile<number>
  /** Milliseconds from send until the body is read, 1000–60000. */
  timeoutMs: Volatile<number>
}

/** Plain values a profile may give each Config field. */
export type ConfigInput = { [K in keyof Config]?: Config[K] extends Volatile<infer T> ? T : never }

/** One route's check while it runs, shared by every caller waiting on it. */
interface SharedCheck {
  readonly controller: AbortController
  readonly settled: Promise<ProviderCheck>
  waiters: number
}

/**
 * Whether a registry entry is a virtual route, such as `combo`, that forwards
 * to other routes and has no endpoint of its own.
 * @param info - one `listProviders()` entry.
 * @returns true when the entry carries `virtual: true`.
 */
export function isVirtualRoute(info: LlmProviderInfo): boolean {
  return 'virtual' in info && info.virtual === true
}

function unknownProvider(provider: string): RemoteError<'provider-health/unknown-provider'> {
  return new RemoteError('provider-health/unknown-provider', `provider "${provider}" is not a registered route with an endpoint`, { provider })
}

function cancelled(): RemoteError<'gateway/cancelled'> {
  return new RemoteError('gateway/cancelled', 'the provider check was cancelled', {})
}

/** Host service behind the `providerHealth` Remote. */
export class ProviderHealthService extends TypertRemoteService {
  static inject = ['llm']

  static Config: z<ConfigInput, Config> = z.object({
    concurrency: z.natural().min(1).max(16).default(4)
      .description('Provider checks in flight at once across every call.').volatile(),
    timeoutMs: z.natural().min(1000).max(60000).default(10000)
      .description('Milliseconds from send until the reply body is read.').volatile(),
  })

  private readonly limiter: Limiter
  private readonly inFlight = new Map<string, SharedCheck>()
  private readonly lifetime = new AbortController()

  /**
   * @param ctx - Host context with the LLM registry.
   * @param config - schema-resolved live configuration.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'providerHealth')
    this.limiter = new Limiter(() => config.concurrency.get())
    ctx.effect(() => () => { this.lifetime.abort() }, 'providerHealth.abort()')
  }

  /**
   * Check one registered route.
   * @param request - the route to check.
   * @param signal - caller cancellation.
   * @returns the route's check.
   * @throws RemoteError `provider-health/unknown-provider` for an unregistered or
   *   virtual route, or `gateway/cancelled` when the caller aborts.
   */
  @Remote('check')
  async check(request: ProviderCheckRequest, signal: AbortSignal): Promise<ProviderCheck> {
    const info = this.ctx.llm.listProviders().find(entry => entry.id === request.provider)
    if (info === undefined || isVirtualRoute(info)) throw unknownProvider(request.provider)
    return this.join(request.provider, signal)
  }

  /**
   * Check every registered route that is not virtual, through the same limiter.
   * @param _request - takes no fields.
   * @param signal - caller cancellation.
   * @returns one check per route, in `listProviders()` order.
   * @throws RemoteError `gateway/cancelled` when the caller aborts.
   */
  @Remote('checkAll')
  async checkAll(_request: ProviderCheckAllRequest, signal: AbortSignal): Promise<ProviderCheck[]> {
    const routes = this.ctx.llm.listProviders().filter(info => !isVirtualRoute(info))
    return Promise.all(routes.map(info => this.join(info.id, signal)))
  }

  /**
   * Fetch the site icon of one route's endpoint origin, without its credential.
   * @param request - the route whose origin serves the icon.
   * @param signal - caller cancellation.
   * @returns the icon as a data URI, which the Host does not store.
   * @throws RemoteError `provider-health/unknown-provider`, `provider-icon/*`, or `gateway/cancelled`.
   */
  @Remote('siteIcon')
  async siteIcon(request: SiteIconRequest, signal: AbortSignal): Promise<SiteIcon> {
    const { provider } = request
    const info = this.ctx.llm.listProviders().find(entry => entry.id === provider)
    if (info === undefined || isVirtualRoute(info)) throw unknownProvider(provider)
    const origin = this.ctx.llm.endpointOrigin(provider)
    if (origin === undefined) {
      throw new RemoteError('provider-icon/not-found', `provider "${provider}" has no site to fetch an icon from`, { provider })
    }
    const callerSignal = AbortSignal.any([signal, this.lifetime.signal])
    const icon = await fetchSiteIcon(origin, { provider, timeoutMs: this.config.timeoutMs.get(), signal: callerSignal })
    return { icon }
  }

  /** Wait on the route's running check, starting one when none runs. */
  private join(provider: string, signal: AbortSignal): Promise<ProviderCheck> {
    const callerSignal = AbortSignal.any([signal, this.lifetime.signal])
    if (callerSignal.aborted) return Promise.reject(cancelled())
    const shared = this.inFlight.get(provider) ?? this.start(provider)
    shared.waiters += 1
    return new Promise<ProviderCheck>((resolve, reject) => {
      let waiting = true
      const leave = (): void => {
        waiting = false
        shared.waiters -= 1
        callerSignal.removeEventListener('abort', onAbort)
      }
      const onAbort = (): void => {
        leave()
        if (shared.waiters === 0) {
          // Nobody else waits: the request is abandoned, and a later caller starts afresh.
          this.forget(provider, shared)
          shared.controller.abort()
        }
        reject(cancelled())
      }
      callerSignal.addEventListener('abort', onAbort, { once: true })
      void shared.settled.then((check) => {
        if (!waiting) return
        leave()
        resolve(check)
      })
    })
  }

  private start(provider: string): SharedCheck {
    const controller = new AbortController()
    const shared: SharedCheck = { controller, waiters: 0, settled: this.run(provider, controller.signal) }
    this.inFlight.set(provider, shared)
    void shared.settled.then(() => { this.forget(provider, shared) })
    return shared
  }

  /** Drop the route's entry unless a newer check already replaced it. */
  private forget(provider: string, shared: SharedCheck): void {
    if (this.inFlight.get(provider) === shared) this.inFlight.delete(provider)
  }

  /** Run one check to a result; it never rejects. */
  private async run(provider: string, signal: AbortSignal): Promise<ProviderCheck> {
    let result: ProviderCheckResult
    try {
      result = await this.limiter.run(signal, () => this.attempt(provider, signal))
    } catch (_error: unknown) {
      // Only an abandoned wait for a slot lands here, and no caller reads it.
      result = { kind: 'unreachable', timedOut: false }
    }
    return { provider, checkedAt: Date.now(), result }
  }

  private async attempt(provider: string, signal: AbortSignal): Promise<ProviderCheckResult> {
    let request: LlmHealthRequest | undefined
    try {
      request = await this.ctx.llm.healthRequest(provider, signal)
    } catch (error: unknown) {
      if (error instanceof LlmError && error.code === 'MISSING_CREDENTIAL') return { kind: 'auth' }
      return { kind: 'unverifiable' }
    }
    if (request === undefined) return { kind: 'unverifiable' }
    return probe(request, { timeoutMs: this.config.timeoutMs.get(), signal, now: Date.now })
  }
}

export default ProviderHealthService
