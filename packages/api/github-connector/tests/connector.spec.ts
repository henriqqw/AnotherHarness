/**
 * The `githubConnector` Remote service over a scripted GitHub CLI
 * (specs/client/0015): local status reads, token and browser sign-in,
 * sign-out, the changed event, the bundled skill's state file, and that no
 * failure carries the token.
 */

import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@squidharness/cordis'
import SkillRegistry from '@squidharness/squid-skill'
import { remoteErrorOf } from '@squidharness/squid-typert-protocol'
import GitHubConnector, { type Config } from '../src/index.ts'
import { GH_ENV } from '../src/gh.ts'
import type { GitHubBrowserLoginEvent } from '../src/types.ts'
import { BAD_TOKEN, FakeGh, GOOD_TOKEN } from './fake-gh.ts'

const contexts: Context[] = []
const roots: string[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

interface Bench {
  ctx: Context
  gh: FakeGh
  connector: GitHubConnector
  changed: () => number
  stateFile: string
}

/** Config overrides a spec passes; an explicit undefined removes the default state file. */
type Overrides = { [K in keyof Config]?: Config[K] | undefined }

/**
 * The Loader resolves defaults through the Config schema when the plugin loads.
 * @param overrides - the fields a spec sets.
 * @returns the overrides typed as the plugin config.
 */
const configOf = (overrides: Overrides): Config => overrides as Config

async function bench(config: Overrides = {}, options: { skills?: boolean } = {}): Promise<Bench> {
  const root = await mkdtemp(join(tmpdir(), 'squid-github-connector-'))
  roots.push(root)
  const stateFile = join(root, 'state', 'github-connector.json')
  const ctx = new Context()
  contexts.push(ctx)
  const gh = new FakeGh()
  gh.install(ctx)
  if (options.skills === true) await ctx.plugin(SkillRegistry)
  let changes = 0
  ctx.on('github-connector/changed', () => { changes++ })
  await ctx.plugin(GitHubConnector, configOf({ stateFile, ...config }))
  return { ctx, gh, connector: ctx.githubConnector, changed: () => changes, stateFile }
}

const signal = (): AbortSignal => new AbortController().signal

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false)
}

async function failureOf(promise: Promise<unknown>) {
  const error = await promise.then(() => undefined, (caught: unknown) => caught)
  const failure = remoteErrorOf(error)
  if (failure === undefined) throw new Error(`expected a RemoteError, got ${String(error)}`)
  return failure
}

async function collect(stream: AsyncIterable<GitHubBrowserLoginEvent>): Promise<GitHubBrowserLoginEvent[]> {
  const events: GitHubBrowserLoginEvent[] = []
  for await (const event of stream) events.push(event)
  return events
}

const DEVICE_OUTPUT = '\n! First copy your one-time code: EC1C-AA52\nOpen this URL to continue in your web browser: https://github.com/login/device\n'

describe('githubConnector.status', () => {
  it('AC-1: reports a missing CLI without running anything', async () => {
    const { gh, connector } = await bench()
    gh.executable = undefined
    expect(await connector.status(signal())).toEqual({ cli: 'missing' })
    expect(gh.calls).toEqual([])
    expect(gh.lookups).toEqual(['gh'])
  })

  it('AC-1: reads version and the signed-in account from local commands only, non-interactively', async () => {
    const { gh, connector, stateFile } = await bench({ command: 'gh-test' })
    gh.user = 'octo-tester'
    expect(await connector.status(signal())).toEqual({
      cli: 'available',
      version: '2.62.0',
      account: { login: 'octo-tester', host: 'github.com', gitProtocol: 'https' },
      loginScopes: ['repo', 'read:org', 'workflow'],
    })
    expect(gh.lookups).toEqual(['gh-test'])
    expect(gh.lines().sort()).toEqual([
      '--version', 'config get --host github.com git_protocol', 'config get --host github.com user',
    ])
    for (const spec of gh.calls) {
      expect(spec.env).toEqual(GH_ENV)
      expect(spec.stdio.stdin).toBe('ignore')
    }
    expect(await exists(stateFile)).toBe(true)
  })

  it('AC-1: reports a signed-out CLI, an unknown version, and no git protocol', async () => {
    const { gh, connector } = await bench()
    gh.version = 'something else\n'
    expect(await connector.status(signal())).toMatchObject({ cli: 'available', version: '', account: null })
    gh.user = 'octo-tester'
    gh.gitProtocol = null
    expect(await connector.status(signal())).toMatchObject({ account: { login: 'octo-tester', gitProtocol: null } })
  })

  it('rethrows a cancelled lookup instead of reporting a missing CLI', async () => {
    const { connector } = await bench()
    const controller = new AbortController()
    controller.abort(new Error('caller left'))
    await expect(connector.status(controller.signal)).rejects.toThrow('caller left')
  })

  it('reads a spawn failure as a signed-out CLI', async () => {
    const { gh, connector } = await bench()
    gh.overrides.set('config get --host github.com user', { reject: new Error('spawn EACCES') })
    expect(await connector.status(signal())).toMatchObject({ cli: 'available', account: null })
  })
})

describe('githubConnector.connectWithToken', () => {
  it('AC-3: signs in with the token on stdin, sets up git, and announces the change', async () => {
    const { gh, connector, changed } = await bench()
    const status = await connector.connectWithToken(`  ${GOOD_TOKEN}\n`, signal())
    expect(status).toMatchObject({ cli: 'available', account: { login: 'octo-tester' } })
    const login = gh.calls.find(spec => spec.argv.includes('--with-token'))!
    expect(login.argv.slice(1)).toEqual(['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--with-token'])
    expect(login.stdio.stdin).toEqual({ data: `${GOOD_TOKEN}\n` })
    for (const spec of gh.calls) expect(spec.argv.join(' ')).not.toContain(GOOD_TOKEN)
    expect(gh.lines()).toContain('auth setup-git --hostname github.com')
    expect(changed()).toBe(1)
  })

  it.each(['', '   ', 'two words', 'x'.repeat(1_025)])('AC-3: rejects the token %j as a bad request without running gh', async (token) => {
    const { gh, connector } = await bench()
    const failure = await failureOf(connector.connectWithToken(token, signal()))
    expect(failure.code).toBe('gateway/bad-request')
    expect(gh.calls).toEqual([])
  })

  it('AC-4: reports a refused token with the CLI message and never the token', async () => {
    const { connector, changed, ctx } = await bench()
    const warn = vi.spyOn(ctx.logger, 'warn')
    const failure = await failureOf(connector.connectWithToken(BAD_TOKEN, signal()))
    expect(failure.code).toBe('github/login-failed')
    expect(failure.message).toBe('error validating token: HTTP 401: Bad credentials ([redacted])')
    expect(JSON.stringify(failure)).not.toContain(BAD_TOKEN)
    expect(failure.message).not.toContain(BAD_TOKEN)
    expect(warn).not.toHaveBeenCalled()
    expect(changed()).toBe(0)
  })

  it('AC-4: removes token-shaped text the CLI prints and falls back to a fixed message', async () => {
    const { gh, connector } = await bench()
    const line = 'auth login --hostname github.com --git-protocol https --with-token'
    gh.overrides.set(line, { exitCode: 1, stderr: `saw ${['github', 'pat', '11ABCDEFGHIJKLMNOPQRSTUV', 'xyz'].join('_')} in output\n` })
    expect((await failureOf(connector.connectWithToken(GOOD_TOKEN, signal()))).message).toBe('saw [redacted] in output')
    gh.overrides.set(line, { exitCode: 1, stderr: '\n' })
    expect((await failureOf(connector.connectWithToken(GOOD_TOKEN, signal()))).message).toBe('gh auth login failed')
  })

  it('AC-4: reports a command that outlives its deadline', async () => {
    const { gh, connector } = await bench({ timeoutMs: 1_000 })
    gh.overrides.set('auth login --hostname github.com --git-protocol https --with-token', { hang: true })
    const failure = await failureOf(connector.connectWithToken(GOOD_TOKEN, signal()))
    expect(failure).toMatchObject({ code: 'github/login-failed', message: 'gh did not finish within 1000 ms' })
  })

  it('AC-4: reports a missing CLI', async () => {
    const { gh, connector } = await bench()
    gh.executable = undefined
    expect((await failureOf(connector.connectWithToken(GOOD_TOKEN, signal()))).code).toBe('github/cli-missing')
  })

  it('AC-4: reports a failed git setup after a successful sign-in, and still announces the sign-in', async () => {
    const { gh, connector, changed } = await bench()
    gh.overrides.set('auth setup-git --hostname github.com', { exitCode: 1, stderr: 'failed to set up git credential helper\n' })
    const failure = await failureOf(connector.connectWithToken(GOOD_TOKEN, signal()))
    expect(failure).toMatchObject({ code: 'github/git-setup-failed', message: 'failed to set up git credential helper' })
    expect(changed()).toBe(1)
  })
})

describe('githubConnector.beginBrowserLogin', () => {
  it('AC-2: yields the device code, then the account once the user authorized it', async () => {
    const { gh, connector, changed } = await bench()
    const started = gh.nextLogin()
    const stream = connector.beginBrowserLogin(signal())[Symbol.asyncIterator]()
    const first = stream.next()
    const login = await started
    expect(login.spec.argv.slice(1)).toEqual([
      'auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web', '--scopes', 'repo,read:org,workflow',
    ])
    expect(login.spec.env).toEqual(GH_ENV)
    login.write(DEVICE_OUTPUT.slice(0, 20))
    login.write(DEVICE_OUTPUT.slice(20))
    expect((await first).value).toEqual({ kind: 'code', code: 'EC1C-AA52', url: 'https://github.com/login/device' })
    const second = stream.next()
    gh.user = 'octo-tester'
    login.write('✓ Authentication complete.\n')
    login.finish(0)
    expect((await second).value).toEqual({
      kind: 'connected', account: { login: 'octo-tester', host: 'github.com', gitProtocol: 'https' },
    })
    expect((await stream.next()).done).toBe(true)
    expect(gh.lines()).toContain('auth setup-git --hostname github.com')
    expect(changed()).toBe(1)
  })

  it('AC-2: falls back to the github.com device page when gh prints no URL', async () => {
    const { gh, connector } = await bench({ loginScopes: ['repo'] })
    const started = gh.nextLogin()
    const events = collect(connector.beginBrowserLogin(signal()))
    const login = await started
    expect(login.spec.argv.at(-1)).toBe('repo')
    login.write('! First copy your one-time code: WXYZ-1234\nOpen this URL: http://evil.example/login\n')
    login.finish(1)
    expect(await events).toEqual([
      { kind: 'code', code: 'WXYZ-1234', url: 'https://github.com/login/device' },
      { kind: 'failed', reason: 'login-failed', message: 'Open this URL: http://evil.example/login' },
    ])
  })

  it('AC-2: reports a provider failure as a failed sign-in', async () => {
    const { gh, connector } = await bench()
    const started = gh.nextLogin()
    const events = collect(connector.beginBrowserLogin(signal()))
    const login = await started
    login.write('error connecting to github.com\n')
    login.fail(new Error('provider lost the process'))
    expect(await events).toEqual([{ kind: 'failed', reason: 'login-failed', message: 'error connecting to github.com' }])
  })

  it('AC-2: reports a missing CLI', async () => {
    const { gh, connector } = await bench()
    gh.executable = undefined
    expect(await collect(connector.beginBrowserLogin(signal()))).toEqual([{ kind: 'failed', reason: 'cli-missing', message: '' }])
  })

  it('AC-2: reports an expired code', async () => {
    const { gh, connector } = await bench()
    const expire = new AbortController()
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => (ms === 900_000 ? expire.signal : timeout(ms)))
    const started = gh.nextLogin()
    const events = collect(connector.beginBrowserLogin(signal()))
    await started
    expire.abort()
    expect(await events).toEqual([{ kind: 'failed', reason: 'timeout', message: '' }])
  })

  it('AC-2: reports a failed git setup and an account the CLI does not record', async () => {
    const { gh, connector, changed } = await bench()
    gh.overrides.set('auth setup-git --hostname github.com', { exitCode: 1, stderr: '' })
    let started = gh.nextLogin()
    let events = collect(connector.beginBrowserLogin(signal()))
    ;(await started).finish(0)
    expect(await events).toEqual([{ kind: 'failed', reason: 'git-setup-failed', message: 'gh auth setup-git failed' }])
    gh.overrides.clear()
    started = gh.nextLogin()
    events = collect(connector.beginBrowserLogin(signal()))
    ;(await started).finish(0)
    expect(await events).toEqual([{ kind: 'failed', reason: 'login-failed', message: '' }])
    expect(changed()).toBe(2)
  })

  it('AC-5: cancelling stops gh and yields nothing more; a newer sign-in cancels the older one', async () => {
    const { gh, connector, changed } = await bench()
    const caller = new AbortController()
    let started = gh.nextLogin()
    const cancelled = collect(connector.beginBrowserLogin(caller.signal))
    await started
    caller.abort()
    expect(await cancelled).toEqual([])
    started = gh.nextLogin()
    const older = collect(connector.beginBrowserLogin(signal()))
    const first = await started
    started = gh.nextLogin()
    const newer = connector.beginBrowserLogin(signal())[Symbol.asyncIterator]()
    const pending = newer.next()
    const second = await started
    expect(await older).toEqual([])
    expect(first.spec.signal?.aborted).toBe(true)
    second.write(DEVICE_OUTPUT)
    expect((await pending).value).toMatchObject({ kind: 'code' })
    await newer.return?.(undefined)
    expect(second.spec.signal?.aborted).toBe(false)
    expect(changed()).toBe(0)
  })
})

describe('githubConnector.disconnect', () => {
  it('AC-6: signs the active account out and announces the change', async () => {
    const { gh, connector, changed, stateFile } = await bench()
    gh.user = 'octo-tester'
    await connector.status(signal())
    expect(await exists(stateFile)).toBe(true)
    expect(await connector.disconnect(signal())).toMatchObject({ cli: 'available', account: null })
    expect(gh.lines()).toContain('auth logout --hostname github.com --user octo-tester')
    expect(changed()).toBe(1)
    expect(await exists(stateFile)).toBe(false)
  })

  it('AC-6: retries without --user on a CLI that predates it', async () => {
    const { gh, connector } = await bench()
    gh.user = 'octo-tester'
    gh.legacyLogout = true
    await connector.disconnect(signal())
    expect(gh.lines().filter(line => line.startsWith('auth logout'))).toEqual([
      'auth logout --hostname github.com --user octo-tester', 'auth logout --hostname github.com',
    ])
  })

  it('AC-6: changes nothing when already signed out', async () => {
    const { gh, connector, changed } = await bench()
    expect(await connector.disconnect(signal())).toMatchObject({ account: null })
    expect(gh.lines().some(line => line.startsWith('auth logout'))).toBe(false)
    expect(changed()).toBe(0)
  })

  it('AC-6: reports a refused sign-out and a missing CLI', async () => {
    const { gh, connector } = await bench()
    gh.user = 'octo-tester'
    gh.overrides.set('auth logout --hostname github.com --user octo-tester', { exitCode: 1, stderr: 'keyring locked\n' })
    expect(await failureOf(connector.disconnect(signal()))).toMatchObject({ code: 'github/logout-failed', message: 'keyring locked' })
    gh.overrides.set('auth logout --hostname github.com --user octo-tester', { exitCode: 1 })
    expect(await failureOf(connector.disconnect(signal()))).toMatchObject({ message: 'gh auth logout failed' })
    gh.executable = undefined
    expect((await failureOf(connector.disconnect(signal()))).code).toBe('github/cli-missing')
  })
})

describe('github skill', () => {
  it('AC-8: offers the skill only after a signed-in account was seen, and withdraws it on sign-out', async () => {
    const { ctx, gh, connector, stateFile } = await bench({}, { skills: true })
    expect((await ctx.skills.list()).map(skill => skill.name)).toEqual([])
    await connector.connectWithToken(GOOD_TOKEN, signal())
    expect(JSON.parse(await readFile(stateFile, 'utf8'))).toEqual({ version: 1, skill: 'github' })
    expect((await ctx.skills.list()).map(skill => skill.name)).toEqual(['github'])
    const skill = await ctx.skills.get('github')
    expect(skill?.content).toContain('Settings → Connectors → GitHub')
    expect(skill?.content).toContain('gh pr create --fill')
    expect(skill).not.toHaveProperty('locator')
    gh.user = null
    await connector.status(signal())
    expect((await ctx.skills.list()).map(skill => skill.name)).toEqual([])
  })

  it('AC-8: never offers the skill without a state file', async () => {
    const { ctx, connector } = await bench({ stateFile: undefined }, { skills: true })
    await connector.connectWithToken(GOOD_TOKEN, signal())
    expect(await ctx.skills.list()).toEqual([])
  })

  it('AC-8: forgets the account when the CLI disappears', async () => {
    const { gh, connector, stateFile } = await bench()
    gh.user = 'octo-tester'
    await connector.status(signal())
    gh.executable = undefined
    await connector.status(signal())
    expect(await exists(stateFile)).toBe(false)
  })

  it('logs an unwritable state file and still answers', async () => {
    const { ctx, gh, connector, stateFile } = await bench()
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    await rm(join(stateFile, '..'), { recursive: true, force: true })
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(stateFile, '..'), 'a file where the directory belongs')
    gh.user = 'octo-tester'
    expect(await connector.status(signal())).toMatchObject({ account: { login: 'octo-tester' } })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('github-connector: could not update'))
  })
})

describe('configuration', () => {
  it.each([
    [{ command: 'bin/gh' }, 'command must be a bare name or an absolute path'],
    [{ stateFile: 'relative/state.json' }, 'stateFile must be an absolute path'],
  ])('AC-9: fails loud at load for %j', async (config, message) => {
    const ctx = new Context()
    contexts.push(ctx)
    new FakeGh().install(ctx)
    await expect(ctx.plugin(GitHubConnector, configOf(config)).await()).rejects.toThrow(message)
  })

  it('AC-9: accepts an absolute command path', async () => {
    const { gh, connector } = await bench({ command: join(tmpdir(), 'gh') })
    await connector.status(signal())
    expect(gh.lookups).toEqual([join(tmpdir(), 'gh')])
  })

  it('removes the service and the skill provider when its fiber is disposed', async () => {
    const root = await mkdtemp(join(tmpdir(), 'squid-github-connector-'))
    roots.push(root)
    const ctx = new Context()
    contexts.push(ctx)
    const gh = new FakeGh()
    gh.install(ctx)
    gh.user = 'octo-tester'
    await ctx.plugin(SkillRegistry)
    const fiber = ctx.plugin(GitHubConnector, configOf({ stateFile: join(root, 'state.json') }))
    await fiber.await()
    await ctx.githubConnector.status(signal())
    expect((await ctx.skills.list()).map(skill => skill.name)).toEqual(['github'])
    await fiber.dispose()
    expect(ctx.get('githubConnector')).toBeUndefined()
    expect(await ctx.skills.list()).toEqual([])
  })
})
