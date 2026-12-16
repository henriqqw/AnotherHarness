import { writeSync } from 'node:fs'
import { expect, it } from 'vitest'

declare global {
  /** Native process exit captured by this fixture's Node preload. */
  function __squidCoverageFixtureExit(code: number): never
}

it('runs in the configured pool', () => {
  writeSync(2, `coverage-fixture-pid: ${process.pid}\n`)
  if (process.env.SQUID_TEST_FORK_OUTCOME === 'exit') {
    globalThis.__squidCoverageFixtureExit(23)
  }
  expect(2 + 2).toBe(4)
})
