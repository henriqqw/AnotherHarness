/**
 * Block and line actions on a Source Control comparison (specs/workspace/0007
 * AC-3 to AC-5). The Host reads both sides afresh, checks that the hunks the
 * user picked from are still the hunks Git would show, and computes the text
 * the target should hold: the index for stage and unstage, the working file
 * for discard. The change is then handed to `git apply` as a patch from the
 * target's current text, so Git refuses it when the target moved underneath.
 */
import { structuredPatch } from 'diff'
import { compareText, isRepositoryPath, readDiffSides, UnsafeRepositoryPathError } from './diff.ts'
import type { DiffRepository, DiffSideContent, WorkingFileReader } from './diff.ts'
import { ScmOperationError } from './operations.ts'
import type { GitCommandRunner } from './status.ts'
import type { ScmDiffHunk, ScmHunkSelection, ScmSelectionRequest } from './types.ts'

/** Context lines around each change of the applied patch, the unified-diff default. */
const PATCH_CONTEXT = 3

/** A selection that names no change of the comparison it claims to come from. */
export class InvalidSelectionError extends Error {
  override readonly name = 'InvalidSelectionError'
}

/** The changes picked in each hunk, by hunk index: every change, or the indexes of the picked lines. */
export type PickedLines = ReadonlyMap<number, 'all' | ReadonlySet<number>>

/** A text split into lines, with whether its last line ends in a newline (true for empty text). */
interface Lines {
  readonly lines: readonly string[]
  readonly newline: boolean
}

/**
 * Split a text into lines the way the comparison does, keeping a carriage return as part of its line.
 * @param text - the text.
 * @returns its lines.
 */
function linesOf(text: string): Lines {
  if (text === '') return { lines: [], newline: true }
  const newline = text.endsWith('\n')
  return { lines: (newline ? text.slice(0, -1) : text).split('\n'), newline }
}

/**
 * Read a hunk from its new side to its old one: what was added is removed.
 * @param hunk - a hunk from old to new.
 * @returns the same change read backwards.
 */
export function reversedHunk(hunk: ScmDiffHunk): ScmDiffHunk {
  return {
    oldStart: hunk.newStart, oldLines: hunk.newLines, newStart: hunk.oldStart, newLines: hunk.oldLines,
    lines: hunk.lines.map(line => line.startsWith('+') ? `-${line.slice(1)}` : line.startsWith('-') ? `+${line.slice(1)}` : line),
  }
}

/**
 * Apply only the picked changes of a comparison to its old side. An unpicked
 * removal keeps its line, and an unpicked addition is left out, so the result
 * sits between the two sides. The result's last line keeps the missing final
 * newline of the side it came from, when it was that side's last line.
 * @param base - the old side's text.
 * @param other - the new side's text.
 * @param hunks - the comparison of `base` with `other`, in file order.
 * @param picked - the changes to apply.
 * @returns the old side with the picked changes applied.
 * @throws InvalidSelectionError when the hunks do not describe `base`.
 */
export function applyPickedLines(base: string, other: string, hunks: readonly ScmDiffHunk[], picked: PickedLines): string {
  const from = linesOf(base)
  const to = linesOf(other)
  const out: { readonly text: string; readonly bare: boolean }[] = []
  const keep = (side: Lines, at: number): void => {
    out.push({ text: side.lines[at] ?? '', bare: at === side.lines.length - 1 && !side.newline })
  }
  let at = 0
  hunks.forEach((hunk, index) => {
    // A hunk with no old lines inserts into an empty side; its start is clamped, whatever convention numbered it.
    const start = hunk.oldLines === 0 ? Math.min(hunk.oldStart, from.lines.length) : hunk.oldStart - 1
    if (start < at || start > from.lines.length) throw new InvalidSelectionError('the hunks are out of order or outside the file')
    while (at < start) keep(from, at++)
    let next = hunk.newLines === 0 ? Math.min(hunk.newStart, to.lines.length) : hunk.newStart - 1
    const pick = picked.get(index)
    hunk.lines.forEach((line, lineIndex) => {
      const chosen = pick === 'all' || pick?.has(lineIndex) === true
      if (line.startsWith('+')) {
        if (chosen) out.push({ text: line.slice(1), bare: next === to.lines.length - 1 && !to.newline })
        next += 1
        return
      }
      if (from.lines[at] !== line.slice(1)) throw new InvalidSelectionError('a hunk does not match the file it compares')
      if (line.startsWith('-')) {
        if (!chosen) keep(from, at)
      } else {
        keep(from, at)
        next += 1
      }
      at += 1
    })
  })
  while (at < from.lines.length) keep(from, at++)
  const last = out.at(-1)
  if (last === undefined) return ''
  return `${out.map(line => line.text).join('\n')}${last.bare ? '' : '\n'}`
}

/**
 * Quote a patch path as Git does when it holds a byte Git would escape.
 * @param path - `a/` or `b/` and the repository path.
 * @returns the path, quoted when needed.
 */
function patchPath(path: string): string {
  if (!/[\0-\x1f"\\\x7f]/.test(path)) return path
  const escaped = path.replace(/[\0-\x1f"\\\x7f]/g, (char) => {
    switch (char) {
      case '"': return '\\"'
      case '\\': return '\\\\'
      case '\t': return '\\t'
      case '\n': return '\\n'
      default: return `\\${char.charCodeAt(0).toString(8).padStart(3, '0')}`
    }
  })
  return `"${escaped}"`
}

/**
 * A Git patch that turns one text of a file into another.
 * @param path - the repository-relative path, the same on both sides.
 * @param from - the text the target holds now.
 * @param to - the text it should hold.
 * @returns the patch, or undefined when the texts are equal.
 */
export function textPatch(path: string, from: string, to: string): string | undefined {
  if (from === to) return undefined
  const { hunks } = structuredPatch(path, path, from, to, undefined, undefined, { context: PATCH_CONTEXT })
  const a = patchPath(`a/${path}`)
  const b = patchPath(`b/${path}`)
  const body = hunks.map(hunk =>
    `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@\n${hunk.lines.map(line => `${line}\n`).join('')}`)
  return `diff --git ${a} ${b}\n--- ${a}\n+++ ${b}\n${body.join('')}`
}

/**
 * Check a selection against the comparison read now and collect its picks.
 * @param hunks - the fresh comparison's hunks.
 * @param selection - the picks, with the hunks the user saw.
 * @returns the picked changes by hunk index.
 * @throws ScmOperationError `scm/patch-failed` when a picked hunk differs from the one shown.
 * @throws InvalidSelectionError when an entry repeats a hunk or picks a line that is not a change.
 */
export function pickedLines(hunks: readonly ScmDiffHunk[], selection: readonly ScmHunkSelection[]): PickedLines {
  if (selection.length === 0) throw new InvalidSelectionError('nothing is selected')
  const picked = new Map<number, 'all' | ReadonlySet<number>>()
  for (const { hunk: index, shown, lines } of selection) {
    if (picked.has(index)) throw new InvalidSelectionError('a hunk is selected twice')
    const hunk = hunks[index]
    if (hunk === undefined || hunk.oldStart !== shown.oldStart || hunk.newStart !== shown.newStart
      || hunk.lines.length !== shown.lines.length || hunk.lines.some((line, at) => line !== shown.lines[at])) {
      throw new ScmOperationError('scm/patch-failed', 'The file changed since its comparison was read.')
    }
    if (lines === undefined) {
      picked.set(index, 'all')
      continue
    }
    if (lines.length === 0) throw new InvalidSelectionError('a hunk entry picks no line')
    for (const line of lines) {
      const text = hunk.lines[line]
      if (!Number.isSafeInteger(line) || text === undefined || !(text.startsWith('+') || text.startsWith('-'))) {
        throw new InvalidSelectionError('a picked line is not an added or removed line of its hunk')
      }
    }
    picked.set(index, new Set(lines))
  }
  return picked
}

/** A side's text, or why lines cannot be picked from it. */
function textOf(content: DiffSideContent, required: boolean): string {
  if (content.kind === 'text') return content.text
  if (content.kind === 'missing' && !required) return ''
  throw new InvalidSelectionError(content.kind === 'missing'
    ? 'the file the action changes does not exist on that side'
    : `lines cannot be picked from a ${content.kind} file`)
}

/** Bounds of the fresh read behind a selection. */
export interface SelectionReadOptions {
  /** Largest side, in bytes, read as text. */
  readonly maxFileBytes: number
  /** Milliseconds the line comparison may run. */
  readonly diffTimeoutMs: number
}

/** The `git apply` command of a selection, with its patch for standard input. */
export interface SelectionCommand {
  readonly args: readonly string[]
  readonly stdin: string
}

/**
 * Build the `git apply` command for a block or line action. Stage applies the
 * picked changes of the Changes comparison to the index; unstage reverts the
 * picked changes of the Staged Changes comparison in the index; discard
 * reverts the picked changes of the Changes comparison in the working file.
 * @param git - command runner.
 * @param repository - the repository's root and read hardening.
 * @param request - the path, the action and the picked changes.
 * @param readWorking - reads the working file.
 * @param options - size and time bounds of the read.
 * @param signal - cancels the reads.
 * @returns the command, or undefined when the picks change nothing.
 * @throws UnsafeRepositoryPathError when a path is not a plain repository path.
 * @throws InvalidSelectionError when the request cannot name changes of the comparison.
 * @throws ScmOperationError `scm/patch-failed` when the comparison changed since it was shown.
 */
export async function selectionCommand(
  git: GitCommandRunner, repository: DiffRepository, request: ScmSelectionRequest, readWorking: WorkingFileReader,
  options: SelectionReadOptions, signal: AbortSignal,
): Promise<SelectionCommand | undefined> {
  const { path, origPath, action, selection } = request
  if (!isRepositoryPath(path) || (origPath !== undefined && !isRepositoryPath(origPath))) {
    throw new UnsafeRepositoryPathError('the path must be relative to the repository root and stay inside it')
  }
  // Changes hold renames only for intent-to-add entries; their lines are staged with the whole file.
  if (origPath !== undefined && action !== 'unstage') throw new InvalidSelectionError('a renamed file in Changes is staged whole')
  const side = action === 'unstage' ? 'index' : 'working-tree'
  const sides = await readDiffSides(git, repository, { path, side, ...origPath === undefined ? {} : { origPath } }, readWorking,
    options.maxFileBytes, signal)
  // Stage changes the old side (the index); unstage and discard change the new side.
  const forward = action === 'stage'
  const before = textOf(sides.before, forward)
  const after = textOf(sides.after, !forward)
  const { hunks } = compareText(sides.before.kind === 'text' ? before : null, sides.after.kind === 'text' ? after : null,
    options.diffTimeoutMs)
  const picked = pickedLines(hunks, selection)
  const target = forward ? before : after
  const result = forward
    ? applyPickedLines(before, after, hunks, picked)
    : applyPickedLines(after, before, hunks.map(reversedHunk), picked)
  const patch = textPatch(path, target, result)
  if (patch === undefined) return undefined
  const args = action === 'discard'
    ? ['apply', '--whitespace=nowarn', '-']
    : ['apply', '--cached', '--whitespace=nowarn', '-']
  return { args, stdin: patch }
}
