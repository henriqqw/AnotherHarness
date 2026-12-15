/** Per-key FIFO serialization. */

/**
 * Runs work for one key one at a time in call order; different keys run
 * independently. A failure is returned to its caller and does not stop the queue.
 */
export class KeyedLock {
  private readonly tails = new Map<string, Promise<void>>()

  /**
   * Queue work behind the running and queued work of the same key.
   * @param key - serialization key.
   * @param work - the operation.
   * @returns the operation's result.
   */
  run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const result = (this.tails.get(key) ?? Promise.resolve()).then(work)
    const tail = result.then(() => undefined, () => undefined)
    this.tails.set(key, tail)
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key)
    })
    return result
  }
}
