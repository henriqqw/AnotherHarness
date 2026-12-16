/**
 * Skill bundles on disk: discovery under a source root, the file walk that never
 * follows a link, safety reasons and limits, per-file hashes, and the tree hash.
 */
import { createHash } from 'node:crypto'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { parseSkillMarkdown, type ParsedSkillMarkdown } from '@squidharness/squid-skill'
import { isBundlePath } from './source.ts'
import type { SkillBundleReason } from './types.ts'

/** Bundle limits from Config. */
export interface BundleLimits {
  readonly maxFilesPerSkill: number
  readonly maxSkillBytes: number
}

/** Paths that `git ls-tree` reported as links (`120000`) or submodules (`160000`), relative to the clone root. */
export interface TreeSpecials {
  readonly links: readonly string[]
  readonly submodules: readonly string[]
}

/** One entry of a walked tree. */
export interface TreeEntry {
  /** Path relative to the walked directory, `/`-separated. */
  readonly path: string
  /** `file` for a regular file, `link` for a symbolic link or junction, `other` for anything else or an unsafe name. */
  readonly kind: 'file' | 'link' | 'other'
  readonly bytes: number
  readonly executable: boolean
}

/** One read file with its hash and review flags. */
export interface BundleFile {
  readonly path: string
  readonly bytes: number
  readonly sha256: string
  readonly executable: boolean
  readonly script: boolean
  readonly binary: boolean
  readonly data: Buffer
}

/** A bundle that a safety reason refuses, with its frontmatter when SKILL.md parsed. */
export interface RefusedBundleContent {
  readonly reasons: readonly SkillBundleReason[]
  readonly skill?: ParsedSkillMarkdown
  readonly files?: undefined
}

/** A bundle that no safety reason refuses, with every file read and hashed. */
export interface CheckedBundleContent {
  readonly reasons: readonly []
  readonly skill: ParsedSkillMarkdown
  readonly files: readonly BundleFile[]
  readonly treeHash: string
}

/** A bundle read from disk; only a checked bundle carries files and a tree hash. */
export type BundleContent = RefusedBundleContent | CheckedBundleContent

/** A bundle that passed every check. */
export interface ValidBundle {
  /** Directory relative to the source root; `.` for the root. */
  readonly path: string
  readonly skill: ParsedSkillMarkdown
  readonly files: readonly BundleFile[]
  readonly treeHash: string
}

/** The listing of one scan. */
export interface SourceListing {
  readonly valid: readonly ValidBundle[]
  readonly invalid: readonly { readonly path: string; readonly name?: string; readonly reason: SkillBundleReason }[]
}

/** Safety reasons first, then frontmatter reasons; a listing shows the first. */
const REASON_ORDER: readonly SkillBundleReason[] = [
  'symbolic-link', 'submodule', 'special-file', 'too-many-files', 'too-large',
  'frontmatter-missing', 'frontmatter-invalid', 'name-invalid', 'name-duplicate',
]

/**
 * Order two strings by code point, which is UTF-8 byte order.
 * @param left - first string.
 * @param right - second string.
 * @returns a negative, zero, or positive comparison.
 */
export function byCodePoint(left: string, right: string): number {
  return Buffer.compare(Buffer.from(left), Buffer.from(right))
}

const SCRIPT_EXTENSIONS = new Set([
  '.sh', '.bash', '.zsh', '.fish', '.ps1', '.psm1', '.bat', '.cmd', '.exe', '.dll', '.so', '.dylib', '.py', '.js',
  '.mjs', '.cjs', '.ts', '.rb', '.pl', '.php', '.lua', '.jar', '.bin', '.com', '.vbs', '.wsf', '.msi', '.command',
])

const UTF8 = new TextDecoder('utf-8', { fatal: true })

/**
 * Walk a directory with `lstat` on every entry, never following a link. A `.git`
 * entry is skipped when `skipGit` is set. The walk stops after `maxFiles + 1` files.
 * @param dir - absolute directory.
 * @param options - whether to skip `.git` and the file count that stops the walk.
 * @param options.skipGit - skip entries named `.git`.
 * @param options.maxFiles - stop once more files than this were found.
 * @returns the entries in walk order and whether the walk stopped early.
 */
export async function walkTree(
  dir: string, options: { readonly skipGit: boolean; readonly maxFiles: number },
): Promise<{ readonly entries: readonly TreeEntry[]; readonly truncated: boolean }> {
  const entries: TreeEntry[] = []
  let files = 0
  const visit = async (absolute: string, relative: string): Promise<boolean> => {
    for (const name of (await readdir(absolute)).sort()) {
      if (options.skipGit && name === '.git') continue
      const path = relative === '' ? name : `${relative}/${name}`
      const info = await lstat(join(absolute, name))
      if (info.isDirectory()) {
        if (!await visit(join(absolute, name), path)) return false
        continue
      }
      const kind = info.isSymbolicLink() ? 'link' : info.isFile() && isBundlePath(path) ? 'file' : 'other'
      entries.push({ path, kind, bytes: info.size, executable: (info.mode & 0o111) !== 0 })
      if (kind === 'file' && ++files > options.maxFiles) return false
    }
    return true
  }
  const complete = await visit(dir, '')
  return { entries, truncated: !complete }
}

/**
 * Hash one file's bytes and derive its review flags.
 * @param path - bundle-relative path.
 * @param data - file bytes.
 * @param executable - executable bit.
 * @returns the hashed file.
 */
export function hashFile(path: string, data: Buffer, executable: boolean): BundleFile {
  let binary = data.subarray(0, 8000).includes(0)
  if (!binary) {
    try {
      UTF8.decode(data)
    } catch {
      binary = true
    }
  }
  const script = executable || data.subarray(0, 2).toString('latin1') === '#!' || SCRIPT_EXTENSIONS.has(extname(path).toLowerCase())
  return { path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), executable, script, binary, data }
}

/**
 * The tree hash: SHA-256 of the JSON array of `[path, executable, sha256]` triples
 * sorted by path in code-point order (UTF-8 byte order is code-point order).
 * @param files - files of one bundle.
 * @returns the hex digest.
 */
export function treeHashOf(files: readonly Pick<BundleFile, 'path' | 'executable' | 'sha256'>[]): string {
  const triples = [...files]
    .sort((left, right) => byCodePoint(left.path, right.path))
    .map(file => [file.path, file.executable, file.sha256])
  return createHash('sha256').update(JSON.stringify(triples)).digest('hex')
}

/**
 * Whether a source-relative path lies in a bundle directory.
 * @param bundle - bundle directory relative to the source root; `.` for the root.
 * @param path - source-relative path.
 * @returns whether the path is the bundle or inside it.
 */
function within(bundle: string, path: string): boolean {
  return bundle === '.' || path === bundle || path.startsWith(`${bundle}/`)
}

/**
 * Read one bundle: walk it, apply the limits and safety reasons, parse SKILL.md, and,
 * when no safety reason applies, read and hash every file.
 * @param dir - absolute bundle directory.
 * @param path - bundle directory relative to the source root; `.` for the root.
 * @param limits - Config limits.
 * @param specials - link and submodule paths from the clone's tree listing.
 * @returns the bundle's reasons, parsed frontmatter, and hashed files.
 */
export async function readBundle(dir: string, path: string, limits: BundleLimits, specials: TreeSpecials): Promise<BundleContent> {
  const reasons = new Set<SkillBundleReason>()
  if (specials.links.some(link => within(path, link))) reasons.add('symbolic-link')
  if (specials.submodules.some(submodule => within(path, submodule))) reasons.add('submodule')
  const walk = await walkTree(dir, { skipGit: true, maxFiles: limits.maxFilesPerSkill })
  const files = walk.entries.filter(entry => entry.kind === 'file')
  if (walk.entries.some(entry => entry.kind === 'link')) reasons.add('symbolic-link')
  if (walk.entries.some(entry => entry.kind === 'other')) reasons.add('special-file')
  if (walk.truncated) reasons.add('too-many-files')
  if (files.reduce((total, file) => total + file.bytes, 0) > limits.maxSkillBytes) reasons.add('too-large')
  const entry = files.find(file => file.path === 'SKILL.md')
  let skill: ParsedSkillMarkdown | undefined
  if (entry !== undefined && entry.bytes <= limits.maxSkillBytes) {
    const parsed = parseSkillMarkdown((await readFile(join(dir, 'SKILL.md'))).toString('utf8'))
    if (parsed.ok) skill = parsed.skill
    else reasons.add(parsed.reason)
  } else if (entry === undefined && !reasons.has('symbolic-link')) {
    reasons.add('frontmatter-missing')
  }
  const sorted = REASON_ORDER.filter(reason => reasons.has(reason))
  // Every path that leaves SKILL.md unparsed also records a reason.
  if (sorted.length > 0 || skill === undefined) return { reasons: sorted, ...skill === undefined ? {} : { skill } }
  const hashed: BundleFile[] = []
  for (const file of files) hashed.push(hashFile(file.path, await readFile(join(dir, ...file.path.split('/'))), file.executable))
  return { reasons: [], skill, files: hashed, treeHash: treeHashOf(hashed) }
}

/**
 * Find bundle directories: a directory holding an entry named `SKILL.md` at most
 * `maxDepth` levels below the root. The walk skips `.git`, enters hidden directories,
 * never follows a link, and does not descend into a bundle.
 * @param root - absolute source root.
 * @param maxDepth - Config `scanMaxDepth`.
 * @returns bundle directories relative to the root, `.` for the root itself.
 */
export async function findBundles(root: string, maxDepth: number): Promise<string[]> {
  const found: string[] = []
  const visit = async (absolute: string, relative: string, depth: number): Promise<void> => {
    const names = (await readdir(absolute)).sort()
    if (names.includes('SKILL.md')) {
      found.push(relative === '' ? '.' : relative)
      return
    }
    if (depth === maxDepth) return
    for (const name of names) {
      if (name === '.git') continue
      const info = await lstat(join(absolute, name))
      if (info.isDirectory()) await visit(join(absolute, name), relative === '' ? name : `${relative}/${name}`, depth + 1)
    }
  }
  await visit(root, '', 0)
  return found
}

/**
 * Scan a source root into a listing; two parsed bundles with one name are both refused.
 * @param root - absolute source root.
 * @param maxDepth - Config `scanMaxDepth`.
 * @param limits - Config limits.
 * @param specials - link and submodule paths of a clone; empty for a local folder.
 * @returns valid bundles by name and refused bundles by path.
 */
export async function scanSource(root: string, maxDepth: number, limits: BundleLimits, specials: TreeSpecials): Promise<SourceListing> {
  const read: { path: string; content: BundleContent }[] = []
  for (const path of await findBundles(root, maxDepth)) {
    read.push({ path, content: await readBundle(path === '.' ? root : join(root, ...path.split('/')), path, limits, specials) })
  }
  const seen = new Set<string>()
  const duplicated = new Set<string>()
  for (const { content } of read) {
    if (content.skill === undefined) continue
    if (seen.has(content.skill.name)) duplicated.add(content.skill.name)
    seen.add(content.skill.name)
  }
  const valid: ValidBundle[] = []
  const invalid: SourceListing['invalid'][number][] = []
  for (const { path, content } of read) {
    if (content.files !== undefined && !duplicated.has(content.skill.name)) {
      valid.push({ path, skill: content.skill, files: content.files, treeHash: content.treeHash })
      continue
    }
    const name = content.skill?.name
    // A checked bundle lands here only because another bundle uses its name.
    invalid.push({ path, ...name === undefined ? {} : { name }, reason: content.reasons[0] ?? 'name-duplicate' })
  }
  valid.sort((left, right) => byCodePoint(left.skill.name, right.skill.name))
  return { valid, invalid }
}
