/**
 * The hardened file comparison behind a Source Control row. Repository sides
 * are read with `git cat-file blob`, which applies no filter, textconv or
 * external diff driver; the working side is read by the caller, so no
 * repository-chosen command runs (specs/workspace/0006 AC-1).
 */
import { structuredPatch } from 'diff'
import { GIT_READ_ENV } from './hardening.ts'
import { isCommitHash } from './history.ts'
import { readRepositoryContext, type GitCommandRunner } from './status.ts'
import type { ScmDiffHunk, ScmDiffRequest, ScmFileDiff, ScmUnavailable } from './types.ts'

/** Context lines around each change, the unified-diff default. */
const CONTEXT_LINES = 3

/** Hunks, whether the timeout degraded them, and the changed-line totals they carry. */
export interface Comparison {
  hunks: ScmDiffHunk[]
  coarse: boolean
  added: number
  deleted: number
}

/**
 * A side's text with every line terminated, so the last line compares by
 * content alone and empty text reads as no lines rather than one empty line.
 */
function terminated(text: string): string {
  return text === '' || text.endsWith('\n') ? text : `${text}\n`
}

/** Content lines of a terminated text; empty text is zero lines. */
function lines(text: string): string[] {
  return text === '' ? [] : text.slice(0, -1).split('\n')
}

/**
 * Compare two texts line by line. A side that is null means the file did not
 * exist. A comparison exceeding `timeoutMs` yields one hunk that deletes every
 * old line and adds every new line.
 * @param before - old text, or null.
 * @param after - new text, or null.
 * @param timeoutMs - milliseconds the line comparison may run.
 * @returns hunks and totals; no hunks when both sides hold the same lines.
 */
export function compareText(before: string | null, after: string | null, timeoutMs: number): Comparison {
  const oldText = terminated(before ?? '')
  const newText = terminated(after ?? '')
  const patch = structuredPatch('', '', oldText, newText, undefined, undefined, { context: CONTEXT_LINES, timeout: timeoutMs })
  let hunks: ScmDiffHunk[]
  let coarse = false
  if (patch === undefined) {
    coarse = true
    const oldLines = lines(oldText)
    const newLines = lines(newText)
    hunks = [{
      oldStart: 1, oldLines: oldLines.length,
      newStart: 1, newLines: newLines.length,
      lines: [...oldLines.map(line => `-${line}`), ...newLines.map(line => `+${line}`)],
    }]
  } else {
    hunks = patch.hunks.map(({ oldStart, oldLines, newStart, newLines, lines: body }) =>
      ({ oldStart, oldLines, newStart, newLines, lines: body }))
  }
  let added = 0
  let deleted = 0
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith('+')) added += 1
      else if (line.startsWith('-')) deleted += 1
    }
  }
  return { hunks, coarse, added, deleted }
}

/** One side of a comparison as read. */
export type DiffSideContent =
  | { readonly kind: 'missing' }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'binary' }
  | { readonly kind: 'oversized' }

/**
 * Reads a working-tree file for the new side, refusing anything larger than `maxBytes`.
 * @param path - repository-relative path, already checked by {@link isRepositoryPath}.
 * @param maxBytes - largest size read as text.
 * @param signal - cancels the read.
 * @returns the side's content.
 */
export type WorkingFileReader = (path: string, maxBytes: number, signal: AbortSignal) => Promise<DiffSideContent>

/** Bounds of one comparison. */
export interface DiffReadOptions {
  /** Largest side, in bytes, compared line by line. */
  readonly maxFileBytes: number
  /** Milliseconds the line comparison may run before it degrades to whole-file replacement. */
  readonly diffTimeoutMs: number
}

/** A request whose path is not a plain path inside the repository. */
export class UnsafeRepositoryPathError extends Error {
  override readonly name = 'UnsafeRepositoryPathError'
}

/**
 * Whether a path names a file inside the repository the way git status prints
 * it: relative, slash-separated, without `.` or `..` segments, outside the git
 * directory, and without a colon on Windows.
 * @param path - the requested path.
 * @returns true for a plain repository-relative path.
 */
export function isRepositoryPath(path: string): boolean {
  if (path === '' || path.length > 4096 || path.includes('\0') || path.includes('\\')) return false
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false
  // On Windows a colon names a drive (`C:x`) or an alternate data stream (`a.txt:s`), never part of a file name.
  if (process.platform === 'win32' && path.includes(':')) return false
  const segments = path.split('/')
  return segments.every(segment => segment !== '' && segment !== '.' && segment !== '..')
    && segments[0]?.toLowerCase() !== '.git'
}

/**
 * Classify text read from either side: a NUL byte marks it binary, as Git decides.
 * @param text - the decoded bytes.
 * @returns text or binary content.
 */
export function classifyText(text: string): DiffSideContent {
  return text.includes('\0') ? { kind: 'binary' } : { kind: 'text', text }
}

/**
 * Read one blob from the repository without filters or textconv.
 * @param git - command runner.
 * @param root - repository root.
 * @param hardening - the repository's read flags.
 * @param spec - a `<rev>:<path>` or `:0:<path>` object name.
 * @param maxBytes - largest blob read as text.
 * @param signal - cancels the commands.
 * @returns the blob's content, or missing when the name resolves to nothing.
 */
export async function readBlob(
  git: GitCommandRunner, root: string, hardening: readonly string[], spec: string, maxBytes: number, signal: AbortSignal,
): Promise<DiffSideContent> {
  const run = (args: readonly string[]) => git.run([...hardening, ...args], { cwd: root, env: GIT_READ_ENV, signal })
  // A missing path, an unborn HEAD and an unmerged index entry all make the name unresolvable.
  const size = await run(['cat-file', '-s', spec])
  if (size.exitCode !== 0) return { kind: 'missing' }
  const bytes = Number(size.stdout.trim())
  if (!Number.isSafeInteger(bytes)) throw new Error(`git cat-file printed an unexpected size for ${spec}`)
  if (bytes > maxBytes) return { kind: 'oversized' }
  const blob = await run(['cat-file', 'blob', spec])
  if (blob.exitCode !== 0) throw new Error(`git cat-file failed: ${blob.stderr.trim()}`)
  if (blob.truncated) return { kind: 'oversized' }
  return classifyText(blob.stdout)
}

/** The repository a side is read from: its root and its read hardening. */
export interface DiffRepository {
  readonly root: string
  readonly hardening: readonly string[]
}

/**
 * Read both sides of a comparison as its group defines them. The caller has
 * checked the request's paths and commit.
 * @param git - command runner.
 * @param repository - the repository's root and read hardening.
 * @param request - the path, side, rename source and commit.
 * @param readWorking - reads the working-tree side.
 * @param maxFileBytes - largest side read as text.
 * @param signal - cancels the reads.
 * @returns the old and new sides.
 */
export async function readDiffSides(
  git: GitCommandRunner, repository: DiffRepository, request: ScmDiffRequest, readWorking: WorkingFileReader, maxFileBytes: number,
  signal: AbortSignal,
): Promise<{ readonly before: DiffSideContent; readonly after: DiffSideContent }> {
  const { path, side, origPath, commit } = request
  const blob = (spec: string) => readBlob(git, repository.root, repository.hardening, spec, maxFileBytes, signal)
  const oldPath = origPath ?? path
  // `:0:` names stage 0 explicitly, so a path such as `1:notes` is never read as a stage number.
  if (commit !== undefined && side === 'commit') {
    // A root commit has no first parent, so its old side is missing, as an added file's is.
    return { before: await blob(`${commit}^1:${oldPath}`), after: await blob(`${commit}:${path}`) }
  }
  const before = side === 'working-tree' ? await blob(`:0:${oldPath}`) : await blob(`HEAD:${oldPath}`)
  const after = side === 'index' ? await blob(`:0:${path}`) : await readWorking(path, maxFileBytes, signal)
  return { before, after }
}

/**
 * Compare one changed path as its group defines the comparison.
 * @param git - command runner.
 * @param cwd - directory inside the repository.
 * @param request - the row's path, group side, rename source and, for a Graph commit, the commit.
 * @param readWorking - reads the working-tree side.
 * @param options - size and time bounds.
 * @param signal - cancels the reads.
 * @returns the comparison, or why the directory has no repository.
 * @throws UnsafeRepositoryPathError when a path is not a plain repository path, or a commit comparison names no full commit.
 */
export async function readFileDiff(
  git: GitCommandRunner, cwd: string, request: ScmDiffRequest, readWorking: WorkingFileReader, options: DiffReadOptions,
  signal: AbortSignal,
): Promise<ScmFileDiff | ScmUnavailable> {
  const { path, side, origPath, commit } = request
  if (!isRepositoryPath(path) || (origPath !== undefined && !isRepositoryPath(origPath))) {
    throw new UnsafeRepositoryPathError('the path must be relative to the repository root and stay inside it')
  }
  if (side === 'commit' && (commit === undefined || !isCommitHash(commit))) {
    throw new UnsafeRepositoryPathError('a commit comparison names its commit by its full object name')
  }
  const repository = await readRepositoryContext(git, cwd, signal)
  if (repository.kind !== 'repository') return repository
  const { before, after } = await readDiffSides(git, repository, request, readWorking, options.maxFileBytes, signal)
  const display = origPath === undefined ? path : `${origPath} → ${path}`
  if (before.kind === 'oversized' || after.kind === 'oversized') return { kind: 'oversized', path, display }
  if (before.kind === 'binary' || after.kind === 'binary') return { kind: 'binary', path, display }
  const oldText = before.kind === 'text' ? before.text : null
  const newText = after.kind === 'text' ? after.text : null
  const { hunks, coarse } = compareText(oldText, newText, options.diffTimeoutMs)
  return { kind: 'text', path, display, before: oldText !== null, after: newText !== null, hunks, coarse }
}
