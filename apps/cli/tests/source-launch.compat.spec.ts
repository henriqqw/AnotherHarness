import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { describe, expect, it } from 'vitest'
import { testProfileResolution } from './profiles/headless/tests/profile-resolution.ts'

/**
 * Keyless source-launch and profile-resolution checks through the production
 * tsx ESM-only entry. The Node compatibility matrix runs this file without a
 * build; source tool execution with native/generated dependencies belongs to
 * the build-backed source-tool suite.
 */

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const squidSourceBin = 'apps/cli/src/bin.ts'

describe('squid SOURCE launcher (node --import tsx/esm)', () => {
  testProfileResolution('src')

  it('launches the source CLI without building', async () => {
    const rootPackage = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8')) as {
      readonly scripts?: Record<string, string>
    }
    expect(rootPackage.scripts?.squid).toBe('node --import tsx/esm apps/cli/src/bin.ts')
  })

  it('boots the source entry and requires a profile', async () => {
    // An isolated home keeps start-up from migrating the developer's own pre-SQUID home directory.
    const home = await mkdtemp(join(tmpdir(), 'squid-source-launch-'))
    try {
      const result = await execa(process.execPath, ['--import', 'tsx/esm', squidSourceBin], {
        cwd: repoRoot,
        env: { SQUID_HOME: home },
        input: '',
        timeout: 25_000,
        killSignal: 'SIGKILL',
        reject: false,
      })
      if (result.timedOut) {
        throw new Error(`squid source launch did not exit within 25s. stdout:\n${result.stdout}\nstderr:\n${result.stderr}`)
      }
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr).toContain('--profile <name> is required')
      expect(result.stdout).toBe('')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  }, 30_000)
})
