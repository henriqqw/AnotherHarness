/** The real host operations behind discovery, over a temporary tree and this machine. */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hostDiscoveryDeps, isDirectoryPath, readDirOrEmpty, readTextOrNull } from '../src/discovery-deps.ts'
import { guidFields, windowsDrives, windowsKnownFolder } from '../src/win32-places.ts'

let root: string

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'squid-discovery-'))
  await mkdir(join(root, 'sub'))
  await writeFile(join(root, 'file.txt'), 'text')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('host discovery operations', () => {
  it('reads text, children, and directory facts, degrading on missing paths', async () => {
    expect(await readTextOrNull(join(root, 'file.txt'))).toBe('text')
    expect(await readTextOrNull(join(root, 'missing'))).toBeNull()
    expect((await readDirOrEmpty(root)).sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'file.txt', isDirectory: false, isSymbolicLink: false },
      { name: 'sub', isDirectory: true, isSymbolicLink: false },
    ])
    expect(await readDirOrEmpty(join(root, 'missing'))).toEqual([])
    expect(await isDirectoryPath(join(root, 'sub'))).toBe(true)
    await expect(isDirectoryPath(join(root, 'missing'))).rejects.toThrow()
  })

  it('binds the process facts and runs commands without a shell', async () => {
    const deps = hostDiscoveryDeps()
    expect(deps.platform).toBe(process.platform)
    expect(deps.home).toBe(homedir())
    const output = await deps.run(process.execPath, ['-e', 'process.stdout.write("ok")'], new AbortController().signal)
    expect(output).toBe('ok')
  })

  it('encodes known-folder GUIDs field by field', () => {
    expect(guidFields('B4BFCC3A-DB2C-424C-B029-7FE99A87C641')).toEqual({
      Data1: 0xB4BFCC3A, Data2: 0xDB2C, Data3: 0x424C, Data4: [0xB0, 0x29, 0x7F, 0xE9, 0x9A, 0x87, 0xC6, 0x41],
    })
  })

  it.runIf(process.platform === 'win32')('reads drives and known folders through Win32', async () => {
    const drives = await windowsDrives()
    expect(drives.length).toBeGreaterThan(0)
    expect(drives.every(drive => /^[A-Z]$/u.test(drive.letter) && drive.type >= 0)).toBe(true)
    const downloads = await windowsKnownFolder('downloads')
    expect(typeof downloads).toBe('string')
    // A second call reuses the loaded bindings.
    expect(await windowsKnownFolder('downloads')).toBe(downloads)
  })
})
