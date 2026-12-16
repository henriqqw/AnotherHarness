/**
 * File-only reader for the branch a Workspace folder is on. It reads
 * `<folder>/.git` (a directory, or a linked-worktree file naming the git
 * directory) and that git directory's `HEAD`, and never runs `git`: running it
 * would execute repository configuration and hooks from a folder the user may
 * not trust.
 */

import { open, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import type { WorkspaceGitState } from './types.ts'

/** Largest `HEAD` or `.git` pointer file the reader accepts, in bytes. */
export const GIT_HEAD_MAX_BYTES = 4096

/** Characters of a detached commit id the state carries. */
const SHORT_COMMIT_LENGTH = 7

const BRANCH_REF = /^ref: refs\/heads\/(\S.*)$/
const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const GITDIR_LINE = /^gitdir: (.+)$/

/**
 * Read the current branch or detached commit of one Workspace folder.
 * @param folder - absolute Workspace directory.
 * @returns the git state, or undefined when the folder is not a readable repository or worktree; never rejects.
 */
export async function readWorkspaceGitState(folder: string): Promise<WorkspaceGitState | undefined> {
  const gitDir = await resolveGitDir(folder)
  if (gitDir === undefined) return undefined
  const head = await readSmallText(join(gitDir, 'HEAD'))
  return head === undefined ? undefined : parseHead(head)
}

/**
 * Parse the two `HEAD` forms the reader understands.
 * @param content - raw `HEAD` text.
 * @returns the branch or detached state, or undefined for any other content.
 */
export function parseHead(content: string): WorkspaceGitState | undefined {
  const line = firstLine(content)
  const name = BRANCH_REF.exec(line)?.[1]
  if (name !== undefined) return { kind: 'branch', name }
  if (COMMIT_ID.test(line)) return { kind: 'detached', commit: line.slice(0, SHORT_COMMIT_LENGTH) }
  return undefined
}

/**
 * Compare two optional git states by value.
 * @param left - previous state.
 * @param right - next state.
 * @returns whether both name the same branch, the same commit, or are both absent.
 */
export function sameGitState(left: WorkspaceGitState | undefined, right: WorkspaceGitState | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  if (left.kind === 'branch') return right.kind === 'branch' && left.name === right.name
  return right.kind === 'detached' && left.commit === right.commit
}

async function resolveGitDir(folder: string): Promise<string | undefined> {
  const dotGit = join(folder, '.git')
  const info = await stat(dotGit).catch(absent)
  if (info === undefined) return undefined
  if (info.isDirectory()) return dotGit
  if (!info.isFile()) return undefined
  const pointer = await readSmallText(dotGit)
  if (pointer === undefined) return undefined
  const target = GITDIR_LINE.exec(firstLine(pointer))?.[1]?.trim()
  if (target === undefined) return undefined
  return isAbsolute(target) ? target : resolve(folder, target)
}

/** Read a file of at most {@link GIT_HEAD_MAX_BYTES}; larger or unreadable files read as undefined. */
async function readSmallText(path: string): Promise<string | undefined> {
  const handle = await open(path, 'r').catch(absent)
  if (handle === undefined) return undefined
  const buffer = Buffer.alloc(GIT_HEAD_MAX_BYTES + 1)
  // A read failure on a file that opened (a directory on some platforms) leaves the state absent.
  const read = await handle.read(buffer, 0, buffer.length, 0).catch(absent)
  await handle.close().catch(absent)
  if (read === undefined || read.bytesRead > GIT_HEAD_MAX_BYTES) return undefined
  return buffer.toString('utf8', 0, read.bytesRead)
}

/** Fold any filesystem failure into an absent value. */
function absent(): undefined {
  return undefined
}

function firstLine(content: string): string {
  const end = content.search(/\r?\n/)
  return (end === -1 ? content : content.slice(0, end)).trim()
}
