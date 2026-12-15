/**
 * Source-entry grammar: Git transport classification, ref names, local paths,
 * duplicate detection, and Host-assigned source ids.
 */
import { isAbsolute, resolve } from 'node:path'
import type { GitProtocol, SkillSourceConfig, SkillSourceEntry, SkillSourceId, SkillSourceRejection, SkillSourceRequest } from './types.ts'

/** Every transport `allowedGitProtocols` may name. */
export const GIT_PROTOCOLS: readonly GitProtocol[] = ['https', 'ssh', 'http', 'git', 'file']

const SOURCE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/

/**
 * Whether a value is a well-formed source id.
 * @param value - candidate id.
 * @returns whether it matches `^[a-z0-9][a-z0-9-]{0,63}$`.
 */
export function isSourceId(value: string): value is SkillSourceId {
  return SOURCE_ID.test(value)
}

/**
 * Read `sources` Config entries back with branded ids.
 * @param entries - entries as the Config field holds them.
 * @returns the same entries as source configs.
 */
export function sourceConfigs(entries: readonly SkillSourceEntry[]): SkillSourceConfig[] {
  return entries.map((entry) => {
    const { id } = entry
    // The Config schema checks the pattern, so only a caller that skips it reaches this.
    if (!isSourceId(id)) throw new Error(`skill-catalog: "${id}" is not a skill source id`)
    return { ...entry, id }
  })
}

/**
 * Whether a bundle-relative path is `/`-separated, normalized, and inside the bundle.
 * Backslashes and colons are refused so no platform reads a separator, a drive, or an
 * alternate data stream into the path.
 * @param path - candidate relative path.
 * @returns whether every segment is a plain name.
 */
export function isBundlePath(path: string): boolean {
  if (path.length === 0 || /[\\:\0]/.test(path)) return false
  return path.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..')
}

/**
 * Whether a ref is a branch or tag name in the accepted subset of Git's grammar.
 * @param ref - candidate ref.
 * @returns whether the ref may be passed to `--branch`.
 */
export function isGitRef(ref: string): boolean {
  return /^[A-Za-z0-9._/-]+$/.test(ref)
    && !ref.startsWith('-') && !ref.startsWith('/')
    && !ref.includes('..') && !ref.includes('//') && !ref.includes('@{')
    && !ref.endsWith('/') && !ref.endsWith('.') && !ref.endsWith('.lock')
}

/**
 * Classify a Git URL's transport the way Git does: a `scheme://` prefix names it, the
 * scp form `[user@]host:path` (no slash before the first colon) is `ssh`, and anything
 * else, including a Windows drive path, is a local `file` path.
 * @param url - clone address.
 * @returns the transport, or the reason the address is refused.
 */
export function gitTransport(url: string): { readonly protocol: GitProtocol } | { readonly reason: SkillSourceRejection } {
  if (url.startsWith('-')) return { reason: 'option-like' }
  if (/^[A-Za-z0-9+.-]+::/.test(url)) return { reason: 'transport-syntax' }
  const [, scheme, authority] = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)/.exec(url) ?? []
  if (scheme !== undefined && authority !== undefined) {
    const protocol = scheme.toLowerCase()
    if (!(GIT_PROTOCOLS as readonly string[]).includes(protocol)) return { reason: 'protocol-not-allowed' }
    if (protocol !== 'ssh' && protocol !== 'file' && authority.includes('@')) return { reason: 'user-info' }
    return { protocol: protocol as GitProtocol }
  }
  const colon = url.indexOf(':')
  if (colon > 1 && !url.slice(0, colon).includes('/')) return { protocol: 'ssh' }
  return isAbsolute(url) ? { protocol: 'file' } : { reason: 'relative-path' }
}

/**
 * Check one source against the grammar and the protocol allowlist; existence and
 * duplicates are the caller's checks.
 * @param source - requested or configured source.
 * @param allowed - Config `allowedGitProtocols`.
 * @returns the refusal reason, or `undefined` when the entry is acceptable.
 */
export function sourceRejection(source: SkillSourceRequest, allowed: readonly GitProtocol[]): SkillSourceRejection | undefined {
  if (source.kind === 'local') return isAbsolute(source.path) ? undefined : 'relative-path'
  const transport = gitTransport(source.url)
  if ('reason' in transport) return transport.reason
  if (!allowed.includes(transport.protocol)) return 'protocol-not-allowed'
  if (source.ref !== undefined && !isGitRef(source.ref)) return 'invalid-ref'
  return undefined
}

/**
 * The location that makes two sources duplicates: the exact URL of a Git source, or
 * the resolved folder of a local one.
 * @param source - requested or configured source.
 * @returns a comparison key.
 */
export function sourceLocation(source: SkillSourceRequest): string {
  return source.kind === 'git' ? `git:${source.url}` : `local:${resolve(source.path)}`
}

/** One refused entry of the `sources` list. */
export interface SourceRefusal {
  /** Position in the list. */
  readonly index: number
  readonly id: SkillSourceId
  readonly reason: SkillSourceRejection
}

/**
 * Validate the configured sources at load: each entry must pass
 * {@link sourceRejection}, and ids and locations must be unique.
 * @param sources - Config `sources`.
 * @param allowed - Config `allowedGitProtocols`.
 * @returns the refused entries in list order.
 */
export function refusedSources(
  sources: readonly SkillSourceConfig[], allowed: readonly GitProtocol[],
): SourceRefusal[] {
  const refused: SourceRefusal[] = []
  const ids = new Set<string>()
  const locations = new Set<string>()
  sources.forEach((source, index) => {
    const location = sourceLocation(source)
    const reason = sourceRejection(source, allowed)
      ?? (ids.has(source.id) || locations.has(location) ? 'duplicate' : undefined)
    ids.add(source.id)
    locations.add(location)
    if (reason !== undefined) refused.push({ index, id: source.id, reason })
  })
  return refused
}

/**
 * Derive a readable id from the last segment of a URL or path, suffixed `-2`, `-3`, …
 * until it is free.
 * @param source - requested source.
 * @param taken - ids already in Config.
 * @returns a new id matching the id grammar.
 */
export function newSourceId(source: SkillSourceRequest, taken: ReadonlySet<string>): SkillSourceId {
  const location = source.kind === 'git' ? source.url : source.path
  const segment = location.split(/[\\/:]+/).filter(part => part.length > 0).at(-1) ?? ''
  const base = segment.replace(/\.git$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '').slice(0, 40).replace(/-+$/, '') || 'source'
  let id = base
  for (let suffix = 2; taken.has(id); suffix++) id = `${base}-${suffix}`
  return id as SkillSourceId
}
