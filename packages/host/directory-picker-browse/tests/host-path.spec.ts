/** Typed-path translation per host kind (spec workspace/0002 AC-6). */

import { describe, expect, it } from 'vitest'
import type { TranslationFacts } from '../src/host-path.ts'
import { translateHostPath } from '../src/host-path.ts'

function facts(host: TranslationFacts['host'], extra: Partial<TranslationFacts> = {}): TranslationFacts {
  return { host, automountRoot: '/mnt/', drives: [], defaultDistribution: async () => 'Ubuntu', ...extra }
}

describe('translateHostPath', () => {
  it('AC-6: translates every form on a Windows host', async () => {
    const windows = facts('windows')
    const cases: [string, string][] = [
      ['C:\\x\\y', 'C:\\x\\y'],
      ['c:/x/y', 'C:\\x\\y'],
      ['D:', 'D:\\'],
      ['\\\\wsl.localhost\\Ubuntu\\home', '\\\\wsl.localhost\\Ubuntu\\home'],
      ['\\\\wsl$\\Ubuntu\\home', '\\\\wsl$\\Ubuntu\\home'],
      ['/mnt/c/Users/x', 'C:\\Users\\x'],
      ['/mnt/d', 'D:\\'],
      ['/home/user/project', '\\\\wsl.localhost\\Ubuntu\\home\\user\\project'],
      ['\\\\server\\share\\x', '\\\\server\\share\\x'],
      ['relative', 'relative'],
    ]
    for (const [typed, expected] of cases) expect(await translateHostPath(typed, windows)).toEqual({ path: expected })
    expect(await translateHostPath('/home/user', facts('windows', { defaultDistribution: async () => undefined })))
      .toEqual({ reason: 'posix-path' })
  })

  it('AC-6: translates every form inside WSL and refuses other distributions', async () => {
    const wsl = facts('wsl', { distribution: 'Ubuntu', drives: [{ letter: 'C', mountPoint: '/mnt/c' }], automountRoot: '/win/' })
    const cases: [string, string][] = [
      ['C:\\Users\\x', '/mnt/c/Users/x'],
      ['C:/', '/mnt/c'],
      ['D:', '/win/d'],
      ['E:\\data', '/win/e/data'],
      ['\\\\wsl.localhost\\ubuntu\\home\\u', '/home/u'],
      ['\\\\wsl$\\Ubuntu', '/'],
      ['//wsl.localhost/Ubuntu/etc', '/etc'],
      ['/mnt/c/x', '/mnt/c/x'],
      ['/home/u', '/home/u'],
    ]
    for (const [typed, expected] of cases) expect(await translateHostPath(typed, wsl)).toEqual({ path: expected })
    expect(await translateHostPath('\\\\wsl.localhost\\Debian\\x', wsl)).toEqual({ reason: 'other-distribution' })
    expect(await translateHostPath('\\\\server\\share', wsl)).toEqual({ reason: 'windows-path' })
    // An unnamed distribution maps any distribution form onto its own root.
    expect(await translateHostPath('\\\\wsl.localhost\\Any\\srv', facts('wsl'))).toEqual({ path: '/srv' })
  })

  it('AC-6: refuses Windows forms on macOS and Linux and keeps POSIX paths', async () => {
    for (const host of ['macos', 'linux'] as const) {
      for (const typed of ['C:\\x', '\\\\wsl.localhost\\Ubuntu\\x', '\\\\server\\share']) {
        expect(await translateHostPath(typed, facts(host))).toEqual({ reason: 'windows-path' })
      }
      expect(await translateHostPath('/mnt/c/x', facts(host))).toEqual({ path: '/mnt/c/x' })
    }
  })
})
