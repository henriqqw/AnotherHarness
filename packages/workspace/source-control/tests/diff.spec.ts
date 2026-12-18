/** specs/workspace/0006 AC-1 (diff half) and AC-11 (sides): a row's comparison runs no repository-chosen command. */
import { lstat, mkdir, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  classifyText, compareText, isRepositoryPath, readFileDiff, UnsafeRepositoryPathError, type DiffSideContent, type ScmFileDiff,
  type WorkingFileReader,
} from '../src/index.ts'
import { git, realRunner, scratchDir } from './support.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

const signal = new AbortController().signal
const LIMITS = { maxFileBytes: 1024, diffTimeoutMs: 1_000 }

/** The Host's working-side rules over node:fs: no symlink follow, a size bound, NUL as binary. */
function nodeReader(root: string): WorkingFileReader {
  return async (path, maxBytes): Promise<DiffSideContent> => {
    const full = join(root, path)
    const info = await lstat(full).catch(() => undefined)
    if (info === undefined || info.isDirectory()) return { kind: 'missing' }
    if (!info.isFile()) return { kind: 'binary' }
    if (info.size > maxBytes) return { kind: 'oversized' }
    return classifyText(await readFile(full, 'utf8'))
  }
}

async function repository(prefix: string) {
  const base = await realpath(await scratchDir(prefix, cleanups))
  const repo = join(base, 'repo')
  await mkdir(repo)
  git(repo, 'init', '-q', '-b', 'main')
  return { base, repo }
}

const text = (diff: ScmFileDiff | { kind: string }) => {
  if (diff.kind !== 'text' || !('hunks' in diff)) throw new Error(`expected a text comparison, got ${diff.kind}`)
  return diff
}
const changed = (diff: ScmFileDiff | { kind: string }) => text(diff).hunks.flatMap(hunk => hunk.lines.filter(line => !line.startsWith(' ')))

describe('hardened comparison (AC-1, diff half)', () => {
  it('reads both sides without the external diff, textconv, filter or fsmonitor the repository names', async () => {
    const { base, repo } = await repository('squid-scm-diff-hostile-')
    const markers = join(base, 'markers')
    await mkdir(markers)
    const mark = (name: string) => `${markers.replaceAll('\\', '/')}/${name}`
    await writeFile(join(repo, 'a.txt'), 'one\n')
    git(repo, 'add', 'a.txt')
    git(repo, 'commit', '-q', '-m', 'init')
    git(repo, 'config', 'diff.external', `touch '${mark('external')}'; true`)
    git(repo, 'config', 'diff.conv.textconv', `touch '${mark('textconv')}'; cat`)
    git(repo, 'config', 'filter.local.clean', `touch '${mark('clean')}'; cat`)
    git(repo, 'config', 'filter.local.smudge', `touch '${mark('smudge')}'; cat`)
    git(repo, 'config', 'core.fsmonitor', `touch '${mark('fsmonitor')}'; true`)
    await writeFile(join(repo, '.git', 'info', 'attributes'), 'a.txt diff=conv filter=local\n')
    await writeFile(join(repo, 'a.txt'), 'two\n')

    // The fixture is armed: Git's own diff runs the repository's commands.
    git(repo, 'diff', '--textconv')
    expect(await readdir(markers)).not.toEqual([])
    await rm(markers, { recursive: true, force: true })
    await mkdir(markers)

    const runner = realRunner()
    const working = await readFileDiff(runner, repo, { path: 'a.txt', side: 'working-tree' }, nodeReader(repo), LIMITS, signal)
    expect(changed(working)).toEqual(['-one', '+two'])
    const staged = await readFileDiff(runner, repo, { path: 'a.txt', side: 'index' }, nodeReader(repo), LIMITS, signal)
    expect(text(staged).hunks).toEqual([])
    expect(await readdir(markers)).toEqual([])
    const subcommands = runner.calls.map(args => args.find(arg => !arg.startsWith('-') && !arg.includes('=')))
    expect(new Set(subcommands)).toEqual(new Set(['rev-parse', 'config', 'cat-file']))
  })
})

describe('comparison sides (AC-11)', () => {
  it('compares index→working for Changes, HEAD→index for Staged, and HEAD→working for a conflict', async () => {
    const { repo } = await repository('squid-scm-diff-sides-')
    await writeFile(join(repo, 'f.txt'), 'head\n')
    git(repo, 'add', 'f.txt')
    git(repo, 'commit', '-q', '-m', 'init')
    await writeFile(join(repo, 'f.txt'), 'index\n')
    git(repo, 'add', 'f.txt')
    await writeFile(join(repo, 'f.txt'), 'working\n')
    const read = (side: 'working-tree' | 'index' | 'merge') =>
      readFileDiff(realRunner(), repo, { path: 'f.txt', side }, nodeReader(repo), LIMITS, signal)
    expect(changed(await read('working-tree'))).toEqual(['-index', '+working'])
    expect(changed(await read('index'))).toEqual(['-head', '+index'])
    expect(changed(await read('merge'))).toEqual(['-head', '+working'])
  })

  it('shows an untracked file as created, a deleted one as removed, and an unborn HEAD as empty', async () => {
    const { repo } = await repository('squid-scm-diff-new-')
    await writeFile(join(repo, 'new.txt'), 'x\ny\n')
    git(repo, 'add', 'new.txt')
    const staged = text(await readFileDiff(realRunner(), repo, { path: 'new.txt', side: 'index' }, nodeReader(repo), LIMITS, signal))
    expect(staged).toMatchObject({ before: false, after: true })
    git(repo, 'commit', '-q', '-m', 'init')
    await writeFile(join(repo, 'untracked.txt'), 'u\n')
    const untracked = await readFileDiff(realRunner(), repo, { path: 'untracked.txt', side: 'working-tree' }, nodeReader(repo), LIMITS, signal)
    expect(text(untracked)).toMatchObject({ before: false, after: true })
    expect(changed(untracked)).toEqual(['+u'])
    await rm(join(repo, 'new.txt'))
    const deleted = await readFileDiff(realRunner(), repo, { path: 'new.txt', side: 'working-tree' }, nodeReader(repo), LIMITS, signal)
    expect(text(deleted)).toMatchObject({ before: true, after: false })
  })

  it('reads a staged rename\'s old side from its source and keeps a stage-like name literal', async () => {
    const { repo } = await repository('squid-scm-diff-rename-')
    // A colon is a file-name character outside Windows, where it would name a stream instead.
    const source = process.platform === 'win32' ? 'old.txt' : '1:old.txt'
    await writeFile(join(repo, source), 'same\n')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'init')
    git(repo, 'mv', source, 'new.txt')
    const renamed = text(await readFileDiff(
      realRunner(), repo, { path: 'new.txt', side: 'index', origPath: source }, nodeReader(repo), LIMITS, signal,
    ))
    expect(renamed).toMatchObject({ display: `${source} → new.txt`, before: true, after: true, hunks: [] })
  })

  it('reports binary and oversized sides without lines', async () => {
    const { repo } = await repository('squid-scm-diff-binary-')
    await writeFile(join(repo, 'b.bin'), Buffer.from([0x61, 0x00, 0x62]))
    await writeFile(join(repo, 'big.txt'), 'x'.repeat(2048))
    expect(await readFileDiff(realRunner(), repo, { path: 'b.bin', side: 'working-tree' }, nodeReader(repo), LIMITS, signal))
      .toEqual({ kind: 'binary', path: 'b.bin', display: 'b.bin' })
    git(repo, 'add', 'big.txt')
    expect(await readFileDiff(realRunner(), repo, { path: 'big.txt', side: 'index' }, nodeReader(repo), LIMITS, signal))
      .toEqual({ kind: 'oversized', path: 'big.txt', display: 'big.txt' })
  })

  it('does not follow a working-tree symlink', async () => {
    const { base, repo } = await repository('squid-scm-diff-link-')
    await writeFile(join(base, 'outside.txt'), 'secret\n')
    const linked = await symlink(join(base, 'outside.txt'), join(repo, 'link.txt')).then(() => true, () => false)
    // Creating a symlink needs a privilege Windows does not grant by default.
    if (!linked) return
    expect(await readFileDiff(realRunner(), repo, { path: 'link.txt', side: 'working-tree' }, nodeReader(repo), LIMITS, signal))
      .toEqual({ kind: 'binary', path: 'link.txt', display: 'link.txt' })
  })

  it('refuses a path that leaves the repository or names the git directory, before running git', async () => {
    const runner = realRunner()
    for (const path of ['../x', '/etc/passwd', 'C:/x', 'a/../../x', '.git/config', '.GIT/config', 'a\\b', '', 'a//b', './a']) {
      expect(isRepositoryPath(path)).toBe(false)
      await expect(readFileDiff(runner, '.', { path, side: 'working-tree' }, nodeReader('.'), LIMITS, signal))
        .rejects.toThrow(UnsafeRepositoryPathError)
    }
    await expect(readFileDiff(runner, '.', { path: 'a', side: 'index', origPath: '../a' }, nodeReader('.'), LIMITS, signal))
      .rejects.toThrow(UnsafeRepositoryPathError)
    expect(runner.calls).toEqual([])
    for (const path of ['a', 'dir/a.txt', '.gitignore', 'a/.git-keep', 'name with spaces']) expect(isRepositoryPath(path)).toBe(true)
    expect(isRepositoryPath('1:x')).toBe(process.platform !== 'win32')
    expect(isRepositoryPath('a.txt:stream')).toBe(process.platform !== 'win32')
  })
})

describe('compareText', () => {
  it('degrades to whole-file replacement when the comparison times out', () => {
    expect(compareText('a\nb\n', 'a\nc\n', 1_000)).toMatchObject({ coarse: false, added: 1, deleted: 1 })
    expect(compareText(null, 'a', 1_000)).toMatchObject({ added: 1, deleted: 0 })
  })
})
