/**
 * The addresses of Source Control's two viewer tabs. A comparison names the
 * Session, the group's side (or `commit` and the commit), the path and a
 * rename's source; a commit names the Session and the commit. The content
 * identifies the tab, so opening the same row or commit again reveals it.
 */
import type { ScmDiffRequest, ScmDiffSide } from '@squidharness/squid-api-source-control/types'
import type { SessionId } from '@squidharness/squid-session/types'

/** Resource-address prefix of a comparison tab. */
export const SCM_DIFF_ADDRESS = 'squid-resource://scm-diff/session/'

/** Resource-address prefix of a commit tab. */
export const SCM_COMMIT_ADDRESS = 'squid-resource://scm-commit/session/'

/** The group sides, in the order of the groups; `commit` is handled apart because it names its commit. */
const GROUP_SIDES: readonly ScmDiffSide[] = ['merge', 'index', 'working-tree']

/** A full object name. */
const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** What a comparison address names. */
export interface ScmDiffCoordinates extends ScmDiffRequest {
  readonly sessionId: SessionId
}

/** What a commit address names. */
export interface ScmCommitCoordinates {
  readonly sessionId: SessionId
  /** The commit's full object name. */
  readonly commit: string
}

/**
 * Mint a comparison tab's address.
 * @param coordinates - the Session and the row's comparison request.
 * @returns a `squid-resource://scm-diff/session/…` address.
 */
export function scmDiffAddress(coordinates: ScmDiffCoordinates): string {
  const { sessionId, side, path, origPath, commit } = coordinates
  const sideParts = side === 'commit' ? [side, commit ?? ''] : [side]
  const parts = [sessionId, ...sideParts, path, ...origPath === undefined ? [] : [origPath]]
  return `${SCM_DIFF_ADDRESS}${parts.map(encodeURIComponent).join('/')}`
}

/**
 * Decode an address's path segments.
 * @param rest - the address after its prefix.
 * @returns the segments, or undefined for a malformed percent sequence.
 */
function segments(rest: string): string[] | undefined {
  try {
    return rest.split('/').map(decodeURIComponent)
  } catch {
    // A malformed percent sequence is not an address this package minted.
    return undefined
  }
}

/**
 * Read the coordinates back out of a comparison address.
 * @param address - a resource address.
 * @returns the coordinates, or undefined for any other address.
 */
export function parseScmDiffAddress(address: string): ScmDiffCoordinates | undefined {
  if (!address.startsWith(SCM_DIFF_ADDRESS)) return undefined
  const decoded = segments(address.slice(SCM_DIFF_ADDRESS.length))
  if (decoded === undefined) return undefined
  const [sessionId = '', side = '', ...rest] = decoded
  if (sessionId === '') return undefined
  let commit: string | undefined
  let tail = rest
  if (side === 'commit') {
    const [hash = '', ...after] = rest
    if (!FULL_HASH.test(hash)) return undefined
    commit = hash
    tail = after
  } else if (!GROUP_SIDES.includes(side as ScmDiffSide)) {
    return undefined
  }
  if (tail.length !== 1 && tail.length !== 2) return undefined
  const [path = '', origPath] = tail
  if (path === '' || origPath === '') return undefined
  return {
    sessionId: sessionId as SessionId, side: side as ScmDiffSide, path,
    ...origPath === undefined ? {} : { origPath }, ...commit === undefined ? {} : { commit },
  }
}

/**
 * Mint a commit tab's address.
 * @param coordinates - the Session and the commit.
 * @returns a `squid-resource://scm-commit/session/…` address.
 */
export function scmCommitAddress(coordinates: ScmCommitCoordinates): string {
  return `${SCM_COMMIT_ADDRESS}${encodeURIComponent(coordinates.sessionId)}/${coordinates.commit}`
}

/**
 * Read the coordinates back out of a commit address.
 * @param address - a resource address.
 * @returns the coordinates, or undefined for any other address.
 */
export function parseScmCommitAddress(address: string): ScmCommitCoordinates | undefined {
  if (!address.startsWith(SCM_COMMIT_ADDRESS)) return undefined
  const decoded = segments(address.slice(SCM_COMMIT_ADDRESS.length))
  if (decoded?.length !== 2) return undefined
  const [sessionId = '', commit = ''] = decoded
  if (sessionId === '' || !FULL_HASH.test(commit)) return undefined
  return { sessionId: sessionId as SessionId, commit }
}

/**
 * A commit's short name, as Git abbreviates it in one-line output.
 * @param commit - the full object name.
 * @returns its first seven characters.
 */
export function shortCommit(commit: string): string {
  return commit.slice(0, 7)
}
