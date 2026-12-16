/** The standalone SDK-minimal bundle's complete declared Cordis tree. */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as yaml from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { entryListSchema } from '@squidharness/cordis-plugin-include'

function packageName(specifier: string): string {
  return specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]!
}

describe('squid-sdk-minimal bundle', () => {
  it('declares one standalone allowlisted tree with every row dependency', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      squid?: { bundle?: { patch?: string } }
    }
    expect(manifest.squid?.bundle?.patch).toBe('./cordis.patch.yml')
    const patches = yaml.load(
      readFileSync(resolve(root, manifest.squid!.bundle!.patch!), 'utf8'),
      { schema: entryListSchema },
    ) as Array<{ insert?: Array<{ id?: string; inject?: string[]; name?: string; config?: Record<string, unknown>; disabled?: unknown }> }>
    expect(patches).toHaveLength(1)
    const rows = patches[0]?.insert ?? []
    expect(rows.map(row => [row.id, row.name])).toEqual([
      ['sdk-app-startup', '@squidharness/squid-sdk-app'],
      ['sdk-jsonrpc-server', '@squidharness/squid-sdk-jsonrpc-server'],
      ['deepseek-llm-api-extensions', '@squidharness/squid-deepseek-llm-api-extensions'],
      ['llm-deepseek', '@squidharness/squid-llm-deepseek-api-key'],
      ['sandbox', '@squidharness/squid-sandbox-local'],
      ['filesystem', '@squidharness/squid-fs-local'],
      ['working-directory', '@squidharness/squid-working-directory'],
      ['tool-working-directory', '@squidharness/squid-tool-working-directory'],
      ['session-projection', '@squidharness/squid-session-projection'],
      ['sandbox-policy', '@squidharness/squid-sandbox-policy'],
      ['subprocess', '@squidharness/squid-subprocess-local'],
      ['pty', '@squidharness/squid-terminal'],
      ['terminal-bash', '@squidharness/squid-terminal-bash'],
      ['terminal-pwsh', '@squidharness/squid-terminal-bash'],
      ['timer', '@squidharness/cordis-plugin-timer'],
      ['llm', '@squidharness/squid-llm'],
      ['session', '@squidharness/squid-session'],
      ['session-title', '@squidharness/squid-session-title'],
      ['system-prompt', '@squidharness/squid-system-prompt'],
      ['tools', '@squidharness/squid-tools'],
      ['mcp-resources', '@squidharness/squid-mcp-resources'],
      ['agent', '@squidharness/squid-agent'],
      ['llm-retry', '@squidharness/squid-llm-retry'],
      ['jobs', '@squidharness/squid-jobs-local'],
      ['agent-loop', '@squidharness/squid-agent-loop'],
      ['persistent-bash', '@squidharness/squid-tool-bash-persistent'],
      ['persistent-pwsh', '@squidharness/squid-tool-pwsh-persistent'],
      ['sessions', '@squidharness/squid-session-persistence-jsonl'],
    ])
    expect(rows.find(row => row.id === 'sdk-app-startup')?.config).toEqual({ profile: 'sdk-minimal' })
    expect(rows.find(row => row.id === 'sdk-jsonrpc-server')).toMatchObject({
      inject: ['sdkAppStartup', 'loader'],
      config: { maxTokensAsSuccess: false },
    })
    expect(rows.find(row => row.id === 'llm-deepseek')?.config).toEqual({
      apiKeyEnv: 'DEEPSEEK_API_KEY',
      defaultContextWindow: { __jsExpr: 'Number(process.env.SQUID_CONTEXT_WINDOW ?? 1000000)' },
      streamIdleTimeoutMs: 172800000,
    })
    expect(rows.find(row => row.id === 'system-prompt')?.config).toEqual({
      includeHarnessIdentity: false,
      includeRuntimeContext: false,
      personaPrefix: { __jsExpr: "process.env.SQUID_SYSTEM_PROMPT ?? 'You are a helpful software engineer assistant.'" },
    })
    expect(rows.find(row => row.id === 'agent-loop')?.config).toEqual({ agents: [] })
    expect(rows.find(row => row.id === 'terminal-bash')).toMatchObject({
      disabled: { __jsExpr: "process.platform === 'win32'" },
    })
    expect(rows.find(row => row.id === 'terminal-pwsh')).toMatchObject({
      disabled: { __jsExpr: "process.platform !== 'win32'" },
      config: { shellDialect: 'pwsh', timeoutMs: 300000 },
    })
    expect(Object.keys(manifest.dependencies ?? {}).sort()).toEqual(
      [...new Set(rows.map(row => row.name).filter((name): name is string => name !== undefined).map(packageName))].sort(),
    )
  })
})
