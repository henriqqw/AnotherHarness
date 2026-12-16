import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GIT_HEAD_MAX_BYTES, parseHead, readWorkspaceGitState, sameGitState } from '../src/git-head.ts'

// AC-6: any process spawn from the reader fails the suite.
vi.mock('node:child_process', () => {
  const forbidden = (): never => { throw new Error('the git reader must not spawn a process') }
  return {
    default: { spawn: forbidden, exec: forbidden, execFile: forbidden, fork: forbidden },
    spawn: forbidden,
    spawnSync: forbidden,
    exec: forbidden,
    execSync: forbidden,
    execFile: forbidden,
    execFileSync: forbidden,
    fork: forbidden,
  }
})

const COMMIT = '3f2a9c1d0e5b6a7c8d9e0f1a2b3c4d5e6f7a8b9c'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'squid-git-head-')))
  roots.push(root)
  return root
}

function repository(head: string): string {
  const folder = tempRoot()
  mkdirSync(join(folder, '.git'))
  writeFileSync(join(folder, '.git', 'HEAD'), head)
  return folder
}

describe('readWorkspaceGitState', () => {
  it('AC-1: reads the branch a repository HEAD names', async () => {
    await expect(readWorkspaceGitState(repository('ref: refs/heads/main\n')))
      .resolves.toEqual({ kind: 'branch', name: 'main' })
    await expect(readWorkspaceGitState(repository('ref: refs/heads/feature/chip-x\r\n')))
      .resolves.toEqual({ kind: 'branch', name: 'feature/chip-x' })
  })

  it('AC-2: follows a linked worktree gitdir file, absolute or relative to the folder', async () => {
    const root = tempRoot()
    const gitDir = join(root, 'main', '.git', 'worktrees', 'wt')
    mkdirSync(gitDir, { recursive: true })
    writeFileSync(join(gitDir, 'HEAD'), 'ref: refs/heads/topic\n')

    const absolute = join(root, 'absolute')
    mkdirSync(absolute)
    writeFileSync(join(absolute, '.git'), `gitdir: ${gitDir}\n`)
    await expect(readWorkspaceGitState(absolute)).resolves.toEqual({ kind: 'branch', name: 'topic' })

    const relative = join(root, 'relative')
    mkdirSync(relative)
    writeFileSync(join(relative, '.git'), 'gitdir: ../main/.git/worktrees/wt\n')
    await expect(readWorkspaceGitState(relative)).resolves.toEqual({ kind: 'branch', name: 'topic' })
  })

  it('AC-3: reports a detached HEAD as its short commit', async () => {
    await expect(readWorkspaceGitState(repository(`${COMMIT}\n`)))
      .resolves.toEqual({ kind: 'detached', commit: '3f2a9c1' })
    expect(parseHead(`${'a'.repeat(64)}\n`)).toEqual({ kind: 'detached', commit: 'aaaaaaa' })
  })

  it('AC-4: leaves the state absent for a folder without a readable, small, well-formed HEAD', async () => {
    await expect(readWorkspaceGitState(tempRoot())).resolves.toBeUndefined()
    await expect(readWorkspaceGitState(join(tempRoot(), 'missing'))).resolves.toBeUndefined()
    // .git exists but HEAD does not.
    const noHead = tempRoot()
    mkdirSync(join(noHead, '.git'))
    await expect(readWorkspaceGitState(noHead)).resolves.toBeUndefined()
    // HEAD is a directory: it opens on some platforms and then fails to read.
    const headDir = tempRoot()
    mkdirSync(join(headDir, '.git', 'HEAD'), { recursive: true })
    await expect(readWorkspaceGitState(headDir)).resolves.toBeUndefined()
    // Over the cap, even with a valid first line.
    await expect(readWorkspaceGitState(repository(`ref: refs/heads/main\n${'x'.repeat(GIT_HEAD_MAX_BYTES)}`)))
      .resolves.toBeUndefined()
    await expect(readWorkspaceGitState(repository('ref: refs/tags/v1\n'))).resolves.toBeUndefined()
    await expect(readWorkspaceGitState(repository('not a head'))).resolves.toBeUndefined()
    await expect(readWorkspaceGitState(repository(''))).resolves.toBeUndefined()
    // A gitdir file in neither form, or naming a missing directory.
    const badPointer = tempRoot()
    writeFileSync(join(badPointer, '.git'), 'nonsense\n')
    await expect(readWorkspaceGitState(badPointer)).resolves.toBeUndefined()
    const lostPointer = tempRoot()
    writeFileSync(join(lostPointer, '.git'), 'gitdir: ./gone\n')
    await expect(readWorkspaceGitState(lostPointer)).resolves.toBeUndefined()
    const hugePointer = tempRoot()
    writeFileSync(join(hugePointer, '.git'), `gitdir: ${'x'.repeat(GIT_HEAD_MAX_BYTES + 1)}`)
    await expect(readWorkspaceGitState(hugePointer)).resolves.toBeUndefined()
  })

  it('AC-6: reads files only and never imports a process API', async () => {
    const source = readFileSync(new URL('../src/git-head.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/child_process|execa|spawn\(/)
    // The mocked module throws on any spawn; a full read succeeds without one.
    await expect(readWorkspaceGitState(repository('ref: refs/heads/main\n')))
      .resolves.toEqual({ kind: 'branch', name: 'main' })
  })
})

describe('sameGitState', () => {
  it('compares states by value', () => {
    expect(sameGitState(undefined, undefined)).toBe(true)
    expect(sameGitState(undefined, { kind: 'branch', name: 'a' })).toBe(false)
    expect(sameGitState({ kind: 'branch', name: 'a' }, { kind: 'branch', name: 'a' })).toBe(true)
    expect(sameGitState({ kind: 'branch', name: 'a' }, { kind: 'detached', commit: 'a' })).toBe(false)
    expect(sameGitState({ kind: 'detached', commit: 'a' }, { kind: 'detached', commit: 'a' })).toBe(true)
    expect(sameGitState({ kind: 'detached', commit: 'a' }, { kind: 'branch', name: 'a' })).toBe(false)
  })
})
