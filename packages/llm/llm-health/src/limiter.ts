/**
 * The concurrency limiter every provider check passes through, across all
 * callers. The limit is read at each admission, so a live Config edit applies
 * to the next check without a remount.
 *
 * @module @squidharness/squid-llm-health/limiter
 */

interface Waiter {
  readonly grant: () => void
}

/** First-come slots with a live limit; a waiter whose signal aborts leaves the queue. */
export class Limiter {
  private active = 0
  private readonly queue: Waiter[] = []

  /** @param limit - reads the current number of slots. */
  constructor(private readonly limit: () => number) {}

  /**
   * Run one task once a slot is free, and free the slot when it settles.
   * @param signal - abandons the wait for a slot; the task itself owns any later cancellation.
   * @param task - the work holding the slot.
   * @returns the task's result.
   * @throws the signal's reason when it aborts before a slot opens.
   */
  async run<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    await this.acquire(signal)
    try {
      return await task()
    } finally {
      this.active -= 1
      this.drain()
    }
  }

  private acquire(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (this.active < this.limit()) {
      this.active += 1
      return Promise.resolve()
    }
    return new Promise<void>((resolve, reject) => {
      const onAbort = (): void => {
        this.queue.splice(this.queue.indexOf(waiter), 1)
        reject(new DOMException('the wait for a check slot was abandoned', 'AbortError'))
      }
      const waiter: Waiter = {
        grant: () => {
          signal.removeEventListener('abort', onAbort)
          this.active += 1
          resolve()
        },
      }
      signal.addEventListener('abort', onAbort, { once: true })
      this.queue.push(waiter)
    })
  }

  private drain(): void {
    while (this.active < this.limit()) {
      const next = this.queue.shift()
      if (next === undefined) return
      next.grant()
    }
  }
}
