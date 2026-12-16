/**
 * Registry tests for `@squidharness/squid-shell-env`: built-in facts, contributor
 * ownership and validation, collection ordering, effect-scoped disposal, and
 * the explicit disposer contract.
 */

import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@squidharness/cordis'
import { ToolCallId } from '@squidharness/squid-llm'
import type { Agent } from '@squidharness/squid-agent'
import { SESSION_FORMAT_VERSION } from '@squidharness/squid-session'
import type { ToolExecution } from '@squidharness/squid-tools'
import { ShellEnvRegistry } from '@squidharness/squid-shell-env'
import * as BashEnvPlugin from '@squidharness/squid-shell-env'

const testToolSignal = new AbortController().signal

afterEach(() => vi.unstubAllEnvs())

function execution(sessionId?: string): ToolExecution {
  return {
    signal: testToolSignal,
    token: Symbol('bash-env-test') as ToolExecution['token'],
    callId: ToolCallId('bash-env-call'),
    rootCallId: ToolCallId('bash-env-call'),
    name: 'bash',
    arguments: { command: 'true' },
    ...(sessionId === undefined
      ? {}
      : {
        agent: {
          session: {
            header: { version: SESSION_FORMAT_VERSION, id: sessionId, createdAt: 0, isSeeded: false },
          },
        } as unknown as Agent,
      }),
  }
}

describe('ShellEnvRegistry', () => {
  it('collects unconditional shell facts and the current agent session id', () => {
    const ctx = new Context()
    const registry = new ShellEnvRegistry(ctx, { squidHome: './test-squid-home' })

    expect(registry.collect(execution())).toEqual({
      SQUID_HOME: resolve('./test-squid-home'),
      SQUID_SHELL: '1',
    })
    expect(registry.collect(execution('session-a'))).toEqual({
      SQUID_HOME: resolve('./test-squid-home'),
      SQUID_SESSION_ID: 'session-a',
      SQUID_SHELL: '1',
    })
  })

  it('collects the launcher-provided profile name and directory when a profile context exists', () => {
    const ctx = new Context()
    ctx.provide('profileContext', {
      name: 'web', dir: '/profiles/web', patchPath: '/profiles/web/cordis.patch.yml', installAnchor: '/squid/package.json',
      cwd: '/work', home: '/home', startedBundles: [], overlays: [], telemetryDisabledEnv: undefined,
    })
    const registry = new ShellEnvRegistry(ctx, { squidHome: './test-squid-home' })
    expect(registry.collect(execution())).toMatchObject({ SQUID_PROFILE: 'web', SQUID_PROFILE_DIR: '/profiles/web' })
    expect(() => registry.register({
      name: 'profile-claimer',
      variables: { SQUID_PROFILE: { description: 'Reserved key.' } },
      resolve: () => ({}),
    })).toThrow(/reserved key "SQUID_PROFILE"/)
  })

  it('resolves SQUID_HOME from the ambient override or the user-home default', () => {
    vi.stubEnv('SQUID_HOME', './ambient-squid-home')
    const fromEnvironment = new ShellEnvRegistry(new Context())
    expect(fromEnvironment.collect(execution()).SQUID_HOME).toBe(resolve('./ambient-squid-home'))

    vi.stubEnv('SQUID_HOME', undefined)
    const fromDefault = new ShellEnvRegistry(new Context())
    expect(fromDefault.collect(execution()).SQUID_HOME).toBe(join(homedir(), '.squid'))
  })

  it('collects declared contributor variables and omits unavailable values', () => {
    const ctx = new Context()
    const registry = new ShellEnvRegistry(ctx, { squidHome: './test-squid-home' })
    registry.register({
      name: 'optional-session-fact',
      variables: {
        SQUID_SESSION_OPTIONAL: { description: 'Optional session-scoped test fact.' },
      },
      resolve: exec => exec.agent === undefined ? {} : { SQUID_SESSION_OPTIONAL: exec.agent.session.header.id },
    })
    registry.register({
      name: 'always-available-fact',
      variables: {
        SQUID_ALWAYS_AVAILABLE: { description: 'Always-available test fact.' },
      },
      resolve: () => ({ SQUID_ALWAYS_AVAILABLE: 'yes' }),
    })

    expect(registry.collect(execution())).not.toHaveProperty('SQUID_SESSION_OPTIONAL')
    expect(registry.collect(execution()).SQUID_ALWAYS_AVAILABLE).toBe('yes')
    expect(registry.collect(execution('session-b')).SQUID_SESSION_OPTIONAL).toBe('session-b')
    expect(registry.list()).toEqual([
      {
        contributor: 'always-available-fact',
        description: 'Always-available test fact.',
        key: 'SQUID_ALWAYS_AVAILABLE',
      },
      {
        contributor: 'optional-session-fact',
        description: 'Optional session-scoped test fact.',
        key: 'SQUID_SESSION_OPTIONAL',
      },
    ])
  })

  it('rejects duplicate variable ownership at registration time', () => {
    const ctx = new Context()
    const registry = new ShellEnvRegistry(ctx, { squidHome: './test-squid-home' })
    registry.register({
      name: 'first',
      variables: { SQUID_SHARED: { description: 'First owner.' } },
      resolve: () => ({ SQUID_SHARED: 'first' }),
    })

    expect(() => registry.register({
      name: 'second',
      variables: { SQUID_SHARED: { description: 'Second owner.' } },
      resolve: () => ({ SQUID_SHARED: 'second' }),
    })).toThrow(/SQUID_SHARED.*first.*second|SQUID_SHARED.*second.*first/)
  })

  it('rejects duplicate contributor names and malformed declarations', () => {
    const registry = new ShellEnvRegistry(new Context(), { squidHome: './test-squid-home' })
    registry.register({
      name: 'declared',
      variables: { SQUID_DECLARED: { description: 'Declared fact.' } },
      resolve: () => ({}),
    })

    expect(() => registry.register({
      name: 'declared',
      variables: { SQUID_ANOTHER: { description: 'Another fact.' } },
      resolve: () => ({}),
    })).toThrow(/already registered/)
    expect(() => registry.register({
      name: ' ',
      variables: { SQUID_BLANK_NAME: { description: 'Blank owner.' } },
      resolve: () => ({}),
    })).toThrow(/name must be non-empty/)
    expect(() => registry.register({
      name: 'invalid-key',
      variables: { squid_invalid: { description: 'Invalid key.' } } as unknown as Record<'SQUID_INVALID', { description: string }>,
      resolve: () => ({}),
    })).toThrow(/invalid key/)
    expect(() => registry.register({
      name: 'reserved-key',
      variables: { SQUID_HOME: { description: 'Reserved key.' } },
      resolve: () => ({}),
    })).toThrow(/reserved key/)
    expect(() => registry.register({
      name: 'blank-description',
      variables: { SQUID_BLANK_DESCRIPTION: { description: ' ' } },
      resolve: () => ({}),
    })).toThrow(/must describe/)
  })

  it('rejects undeclared variables returned by a contributor', () => {
    const ctx = new Context()
    const registry = new ShellEnvRegistry(ctx, { squidHome: './test-squid-home' })
    registry.register({
      name: 'drifted-provider',
      variables: { SQUID_DECLARED: { description: 'Declared fact.' } },
      resolve: () => ({ SQUID_UNDECLARED: 'bad' }),
    })

    expect(() => registry.collect(execution())).toThrow(/drifted-provider.*SQUID_UNDECLARED/)
  })

  it('rejects non-string values returned by a contributor', () => {
    const registry = new ShellEnvRegistry(new Context(), { squidHome: './test-squid-home' })
    registry.register({
      name: 'wrong-value-type',
      variables: { SQUID_STRING: { description: 'String fact.' } },
      resolve: () => ({ SQUID_STRING: 42 }) as unknown as Record<'SQUID_STRING', string>,
    })

    expect(() => registry.collect(execution())).toThrow(/wrong-value-type.*non-string.*SQUID_STRING/)
  })

  it('removes an effect-scoped contributor when its plugin is disposed', async () => {
    const ctx = new Context()
    const registry = new ShellEnvRegistry(ctx, { squidHome: './test-squid-home' })
    const fiber = await ctx.plugin({
      inject: ['shellEnv'],
      apply(inner: Context) {
        inner.shellEnv.register({
          name: 'temporary',
          variables: { SQUID_TEMPORARY: { description: 'Temporary fact.' } },
          resolve: () => ({ SQUID_TEMPORARY: 'present' }),
        })
      },
    })

    expect(registry.collect(execution()).SQUID_TEMPORARY).toBe('present')
    await fiber.dispose()
    expect(registry.collect(execution())).not.toHaveProperty('SQUID_TEMPORARY')
  })

  it('returns an explicit contributor disposer', () => {
    const registry = new ShellEnvRegistry(new Context(), { squidHome: './test-squid-home' })
    const dispose = registry.register({
      name: 'explicit-disposal',
      variables: { SQUID_EXPLICIT_DISPOSAL: { description: 'Explicitly disposed fact.' } },
      resolve: () => ({ SQUID_EXPLICIT_DISPOSAL: 'present' }),
    })

    expect(registry.collect(execution()).SQUID_EXPLICIT_DISPOSAL).toBe('present')
    dispose()
    expect(registry.collect(execution())).not.toHaveProperty('SQUID_EXPLICIT_DISPOSAL')
  })

  it('the plugin registers the service with no contributors on load', async () => {
    const ctx = new Context()
    await ctx.plugin(BashEnvPlugin)
    expect(ctx.shellEnv).toBeInstanceOf(ShellEnvRegistry)
    expect(ctx.shellEnv.list()).toEqual([])
  })
})
