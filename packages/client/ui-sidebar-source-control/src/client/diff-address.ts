/**
 * The address of one Source Control comparison tab. The Session, the group's
 * side, the path and a rename's source identify the content, so opening the
 * same row again reveals the same tab.
 */
import type { ScmDiffRequest, ScmDiffSide } from '@squidharness/squid-api-source-control/types'
import type { SessionId } from '@squidharness/squid-session/types'

/** Resource-address prefix of a comparison tab. */
export const SCM_DIFF_ADDRESS = 'squid-resource://scm-diff/session/'

/** Every group side, in the order of the groups. */
const SIDES: readonly ScmDiffSide[] = ['merge', 'index', 'working-tree']

/** What a comparison address names. */
export interface ScmDiffCoordinates extends ScmDiffRequest {
  readonly sessionId: SessionId
}

/**
 * Mint a comparison tab's address.
 * @param coordinates - the Session and the row's comparison request.
 * @returns a `squid-resource://scm-diff/session/…` address.
 */
export function scmDiffAddress(coordinates: ScmDiffCoordinates): string {
  const { sessionId, side, path, origPath } = coordinates
  const parts = [sessionId, side, path, ...origPath === undefined ? [] : [origPath]]
  return `${SCM_DIFF_ADDRESS}${parts.map(encodeURIComponent).join('/')}`
}

/**
 * Read the coordinates back out of a comparison address.
 * @param address - a resource address.
 * @returns the coordinates, or undefined for any other address.
 */
export function parseScmDiffAddress(address: string): ScmDiffCoordinates | undefined {
  if (!address.startsWith(SCM_DIFF_ADDRESS)) return undefined
  const parts = address.slice(SCM_DIFF_ADDRESS.length).split('/')
  if (parts.length !== 3 && parts.length !== 4) return undefined
  let decoded: string[]
  try {
    decoded = parts.map(decodeURIComponent)
  } catch {
    // A malformed percent sequence is not an address this package minted.
    return undefined
  }
  const [sessionId = '', side = '', path = '', origPath] = decoded
  const known = SIDES.find(candidate => candidate === side)
  if (sessionId === '' || known === undefined || path === '' || origPath === '') return undefined
  return { sessionId: sessionId as SessionId, side: known, path, ...origPath === undefined ? {} : { origPath } }
}
