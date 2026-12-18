/** Fixtures: a git runner over the real executable and temporary repositories. */
import { execFile, execFileSync } from 'node:child_process'
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { classifyText } from '../src/index.ts'
import type { DiffSideContent, GitCommandResult, GitCommandRunner, WorkingFileReader } from '../src/index.ts'

/**
 * Run git synchronously inside a fixture repository, as the test author.
 * @param cwd - repository directory.
 * @param args - git arguments.
 * @returns stdout.
 */
export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  })
}

/**
 * A runner over the real git executable.
 * @param env - environment layered under each command's own.
 * @returns the runner and the argument lists it ran.
 */
export function realRunner(env: Readonly<Record<string, string>> = {}): GitCommandRunner & { calls: string[][] } {
  const calls: string[][] = []
  return {
    calls,
    run: (args, options) => new Promise<GitCommandResult>((done) => {
      calls.push([...args])
      const child = execFile('git', [...args], {
        cwd: options.cwd, encoding: 'utf8', signal: options.signal, maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, ...env, ...options.env },
      }, (error, stdout, stderr) => {
        const code = error === null ? 0 : error.code
        done({ exitCode: typeof code === 'number' ? code : null, stdout, stderr, truncated: false })
      })
      child.stdin?.end(options.stdin ?? '')
    }),
  }
}

/**
 * A runner answering from a fixed list.
 * @param results - one result per call, in order.
 * @returns the runner and the argument lists it received.
 */
export function scriptedRunner(...results: GitCommandResult[]): GitCommandRunner & { calls: string[][] } {
  const calls: string[][] = []
  return {
    calls,
    run: (args) => {
      calls.push([...args])
      const next = results.shift()
      if (next === undefined) throw new Error(`unexpected git ${args.join(' ')}`)
      return Promise.resolve(next)
    },
  }
}

/**
 * One settled command.
 * @param exitCode - exit code.
 * @param stdout - standard output.
 * @param stderr - standard error.
 * @param truncated - whether stdout was cut.
 * @returns the result.
 */
export function result(exitCode: number | null, stdout = '', stderr = '', truncated = false): GitCommandResult {
  return { exitCode, stdout, stderr, truncated }
}

/**
 * A temporary directory removed by the returned cleanup.
 * @param prefix - directory name prefix.
 * @param cleanups - cleanup list the removal joins.
 * @returns the directory.
 */
export async function scratchDir(prefix: string, cleanups: Array<() => Promise<unknown>>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}

/**
 * The Host's working-side rules over node:fs: no symlink follow, a size bound, NUL as binary.
 * @param root - the directory paths resolve against.
 * @returns the reader.
 */
export function nodeReader(root: string): WorkingFileReader {
  return async (path, maxBytes): Promise<DiffSideContent> => {
    const full = join(root, path)
    const info = await lstat(full).catch(() => undefined)
    if (info === undefined || info.isDirectory()) return { kind: 'missing' }
    if (!info.isFile()) return { kind: 'binary' }
    if (info.size > maxBytes) return { kind: 'oversized' }
    return classifyText(await readFile(full, 'utf8'))
  }
}
