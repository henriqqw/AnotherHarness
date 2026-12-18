/**
 * What a generated commit message is drafted from (specs/workspace/0007 AC-7
 * and AC-8): the staged changes as a per-file summary and a unified diff, both
 * read from the index without filters, textconv or an external diff program,
 * and the diff cut to a byte budget so a large commit sends a bounded request.
 */
import { parseCommitFiles } from './history.ts'
import type { ScmMessageInput, ScmStatus } from './types.ts'

/** `git diff` over the staged changes, as name-status records. */
export const STAGED_SUMMARY_ARGS: readonly string[] = [
  'diff', '--cached', '--name-status', '-z', '-M', '--no-color', '--no-ext-diff', '--no-textconv', '--',
]

/** `git diff` over the staged changes, as one unified diff. */
export const STAGED_DIFF_ARGS: readonly string[] = ['diff', '--cached', '-M', '--no-color', '--no-ext-diff', '--no-textconv', '--']

/** The name-status letter of each status, as the summary spells it. */
const LETTER: Readonly<Record<ScmStatus, string>> = {
  modified: 'M', added: 'A', deleted: 'D', renamed: 'R', copied: 'C', 'type-changed': 'T', untracked: 'U', conflicted: 'U',
}

/**
 * Cut a text to at most `maxBytes` UTF-8 bytes, ending at a line boundary when one fits.
 * @param text - the text.
 * @param maxBytes - the budget.
 * @returns the kept text and whether anything was cut.
 */
export function cutToBytes(text: string, maxBytes: number): { readonly text: string; readonly truncated: boolean } {
  const bytes = new TextEncoder().encode(text)
  if (bytes.length <= maxBytes) return { text, truncated: false }
  // A cut inside a character decodes to a replacement character; ending at a newline drops it with the partial line.
  const head = new TextDecoder().decode(bytes.subarray(0, maxBytes))
  const newline = head.lastIndexOf('\n')
  return { text: newline < 0 ? head.replace(/\uFFFD$/, '') : head.slice(0, newline + 1), truncated: true }
}

/**
 * Assemble the input of a generated message.
 * @param nameStatus - output of {@link STAGED_SUMMARY_ARGS}.
 * @param diff - output of {@link STAGED_DIFF_ARGS}.
 * @param maxBytes - the most diff bytes the request may carry.
 * @param outputCut - whether the command runner already cut the diff at its own output bound.
 * @returns one summary line per staged path, the diff within the budget, and whether it was cut.
 */
export function messageInput(nameStatus: string, diff: string, maxBytes: number, outputCut = false): ScmMessageInput {
  const files = parseCommitFiles(nameStatus)
  const summary = files.map(file => file.origPath === undefined
    ? `${LETTER[file.status]} ${file.path}`
    : `${LETTER[file.status]} ${file.origPath} -> ${file.path}`)
  const cut = cutToBytes(diff, maxBytes)
  return { files: files.length, summary, diff: cut.text, truncated: cut.truncated || outputCut }
}

/** The fixed instruction a generated commit message is requested with. */
export const MESSAGE_INSTRUCTION = [
  'You write git commit messages.',
  'Write one commit message for the staged changes the user sends.',
  'Start with a summary line in the imperative mood of at most 72 characters.',
  'Add a blank line and a short body only when the summary cannot say why the change was made.',
  'Reply with the message alone: no quotes, no code fences, no commentary.',
].join(' ')

/**
 * The user text of a generated message's request: the per-file summary, then
 * the diff, and a line saying the diff was cut when it was.
 * @param input - the staged changes, from {@link messageInput}.
 * @param maxBytes - the byte budget the diff was cut to, named when it was cut.
 * @returns the text.
 */
export function messagePrompt(input: ScmMessageInput, maxBytes: number): string {
  const cut = input.truncated ? `\n\nThe diff above was cut at ${maxBytes} bytes; the summary lists every staged file.` : ''
  return `Staged files:\n${input.summary.join('\n')}\n\nStaged diff:\n${input.diff}${cut}`
}
