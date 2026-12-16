import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AGENTS_HOME_DIR_NAME,
  DEFAULT_AGENTS_HOME_DISPLAY,
  DEFAULT_SQUID_HOME_DISPLAY,
  SQUID_HOME_DIR_NAME,
  agentsHomeDisplay,
  canonicalizeWatchPath,
  defaultAgentsHome,
  defaultSquidHome,
  squidCachePath,
  squidHomeDisplay,
  squidHomePath,
  expandHomePath,
  resolveAgentsHome,
  resolveSquidHome,
} from '@squidharness/squid-home-paths'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('squid path helpers', () => {
  it('owns the shared default SQUID home directory name', () => {
    expect(SQUID_HOME_DIR_NAME).toBe('.squid')
    expect(DEFAULT_SQUID_HOME_DISPLAY).toBe('~/.squid')
    expect(defaultSquidHome()).toBe(join(homedir(), '.squid'))
  })

  it('expands tilde paths without changing non-tilde paths', () => {
    expect(expandHomePath('~')).toBe(homedir())
    expect(expandHomePath('~/.squid')).toBe(join(homedir(), '.squid'))
    expect(expandHomePath('~\\.squid')).toBe(join(homedir(), '.squid'))
    expect(expandHomePath('/tmp/.squid')).toBe('/tmp/.squid')
    expect(expandHomePath('~other/.squid')).toBe('~other/.squid')
  })

  it('resolves explicit path before SQUID_HOME and the default', () => {
    const envHome = join(homedir(), 'env-squid')

    expect(resolveSquidHome('/tmp/explicit-squid', { SQUID_HOME: '~/env-squid' })).toBe(resolve('/tmp/explicit-squid'))
    expect(resolveSquidHome(undefined, { SQUID_HOME: '~/env-squid' })).toBe(envHome)
    expect(resolveSquidHome(undefined, {})).toBe(defaultSquidHome())
  })

  it('treats an empty or whitespace-only SQUID_HOME as unset', () => {
    expect(resolveSquidHome(undefined, { SQUID_HOME: '' })).toBe(defaultSquidHome())
    expect(resolveSquidHome(undefined, { SQUID_HOME: '   ' })).toBe(defaultSquidHome())
  })

  it('joins child segments onto the resolved SQUID_HOME', () => {
    vi.stubEnv('SQUID_HOME', '~/env-squid')
    expect(squidHomePath()).toBe(join(homedir(), 'env-squid'))
    expect(squidHomePath('storages', 'cache')).toBe(join(homedir(), 'env-squid', 'storages', 'cache'))
  })

  it('labels a resolved home by whether it is the default root', () => {
    expect(squidHomeDisplay(resolve(defaultSquidHome()))).toBe('~/.squid')
    expect(squidHomeDisplay('/some/other/root')).toBe('$SQUID_HOME')
  })

  it('owns the shared default agents home directory name', () => {
    expect(AGENTS_HOME_DIR_NAME).toBe('.agents')
    expect(DEFAULT_AGENTS_HOME_DISPLAY).toBe('~/.agents')
    expect(defaultAgentsHome()).toBe(join(homedir(), '.agents'))
  })

  it('resolves an explicit agents home before SQUID_AGENTS_HOME and the default', () => {
    const envHome = join(homedir(), 'env-agents')

    expect(resolveAgentsHome('/tmp/explicit-agents', { SQUID_AGENTS_HOME: '~/env-agents' })).toBe(resolve('/tmp/explicit-agents'))
    expect(resolveAgentsHome(undefined, { SQUID_AGENTS_HOME: '~/env-agents' })).toBe(envHome)
    expect(resolveAgentsHome(undefined, {})).toBe(defaultAgentsHome())
  })

  it('treats an empty or whitespace-only SQUID_AGENTS_HOME as unset', () => {
    expect(resolveAgentsHome(undefined, { SQUID_AGENTS_HOME: '' })).toBe(defaultAgentsHome())
    expect(resolveAgentsHome(undefined, { SQUID_AGENTS_HOME: '   ' })).toBe(defaultAgentsHome())
  })

  it('labels a resolved agents home by whether it is the default root', () => {
    expect(agentsHomeDisplay(resolve(defaultAgentsHome()))).toBe('~/.agents')
    expect(agentsHomeDisplay('/some/other/root')).toBe('$SQUID_AGENTS_HOME')
  })

  it.each([
    [undefined, join(homedir(), '.squid')],
    ['', join(homedir(), '.squid')],
    ['   ', join(homedir(), '.squid')],
    ['~/env-squid', join(homedir(), 'env-squid')],
    ['./relative-squid', resolve('./relative-squid')],
  ] as const)('resolves cache paths with SQUID_HOME=%j', (home, expectedHome) => {
    vi.stubEnv('SQUID_HOME', home)
    try {
      expect(squidCachePath()).toBe(join(expectedHome, 'cache'))
      expect(squidCachePath('models', 'index.json')).toBe(join(expectedHome, 'cache', 'models', 'index.json'))
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('resolves configured cache homes before the environment', () => {
    vi.stubEnv('SQUID_HOME', '~/env-squid')
    try {
      expect(squidCachePath({ squidHome: '~/explicit-squid' })).toBe(join(homedir(), 'explicit-squid', 'cache'))
      expect(squidCachePath({ squidHome: './explicit-squid' }, 'attachments', 'request-images'))
        .toBe(resolve('./explicit-squid/cache/attachments/request-images'))
      expect(squidCachePath({}, 'attachments')).toBe(join(homedir(), 'env-squid', 'cache', 'attachments'))
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('canonicalizes a watcher ancestor while preserving a missing suffix', async () => {
    const root = await mkdtemp(join(tmpdir(), 'squid-watch-path-'))
    const target = join(root, 'target')
    const alias = join(root, 'alias')
    try {
      await mkdir(target)
      await symlink(target, alias, process.platform === 'win32' ? 'junction' : 'dir')
      await expect(canonicalizeWatchPath(alias)).resolves.toBe(await realpath(target))
      await expect(canonicalizeWatchPath(join(alias, 'later', 'config.yml'))).resolves.toBe(
        join(await realpath(target), 'later', 'config.yml'),
      )
      const file = join(root, 'file')
      await writeFile(file, 'not a directory')
      await expect(canonicalizeWatchPath(join(file, 'child'))).rejects.toMatchObject({ code: 'ENOTDIR' })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
