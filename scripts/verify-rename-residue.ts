/**
 * Verify that the pre-SQUID product name does not return to tracked files.
 *
 * The product was AnotherHarness before it became SQUID
 * ([spec 0007](../specs/client/0007-rename-to-squid.md)). Old spellings stay
 * only where released data or frozen records contain them, or where code reads
 * data written under the old name; {@link RESIDUE_ALLOWED_PATHS} and
 * {@link RESIDUE_ALLOWED_TOKENS} list those places. Every other occurrence
 * fails the gate.
 */

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')

/** Spellings of the old name that must not appear outside the allowlist. */
export const RESIDUE_PATTERNS: readonly RegExp[] = [
  /anotherharness|another[-_]harness/i,
  /(?<![A-Za-z0-9])AH_[A-Z]/,
  /(?<![A-Za-z0-9])ah-[a-z]/,
  /~\/\.ah(?![A-Za-z0-9])/,
]

/**
 * Repository paths that may keep old spellings: frozen records, released data,
 * binary files, and the code and tests that read data written under the old name.
 */
export const RESIDUE_ALLOWED_PATHS: readonly RegExp[] = [
  /\.jsonl$/,
  /\.(png|jpe?g|webp|gif|ico|icns|woff2?|ttf|otf|xlsx|zip|gz|tgz|wasm|pdf)$/i,
  /^docs\/persistence-changes\//,
  /^\.agents\/notes\/archived\//,
  /^docs\/upgrade-guide\/v0\.1\.7-rc\.2\//,
  /^docs\/upgrade-guide\/v0\.2\.0-rc\.2\//,
  /^docs\/upgrade-guide\/v0\.2\.1-alpha\.1\//,
  /^docs\/upgrade-guide\/v0\.2\.1-alpha\.2\/rename-to-squid\//,
  /^specs\/client\/0001-anotherharness-brand-identity\.md$/,
  /^specs\/client\/0007-rename-to-squid\.md$/,
  /^scripts\/verify-rename-residue(\.spec)?\.ts$/,
  /^scripts\/install-lefthook\.mjs$/,
  /^packages\/util\/home-paths\/(src\/index\.ts|tests\/legacy-home-migration\.spec\.ts)$/,
  /^apps\/desktop\/(src\/legacy-user-data\.ts|tests\/legacy-user-data-migration\.spec\.ts)$/,
  /^packages\/client\/web\/(src\/legacy-storage\.ts|tests\/legacy-storage-keys\.client\.spec\.ts)$/,
  /^packages\/boot\/app-boot\/(src|tests)\/legacy-(plugin-names|profile)(\.spec)?\.ts$/,
  /^packages\/session\/session-format-v[0-9]-to-v[0-9]\/(src|tests)\//,
]

/** Persisted identifiers and external addresses that keep their old spelling everywhere. */
export const RESIDUE_ALLOWED_TOKENS: readonly RegExp[] = [
  /ah-session-title-llm/g,
  /ah-compaction-basic/g,
  /ah-translation-target:/g,
  /henriqqw\/AnotherHarness/g,
  /github\.com\/another-harness\//g,
  /0001-anotherharness-brand-identity/g,
  // Text a recorded model response produced; refreshed expectations copy it verbatim.
  /ah-sdk-proof-7391/g,
]

/** Long base64 or digest runs, which may contain any letter sequence. */
const OPAQUE_TOKEN = /[A-Za-z0-9+/]{24,}={0,2}/g

/** One line that still uses the old name. */
export interface RenameResidue {
  /** Repository-relative path in POSIX separators. */
  readonly file: string
  /** One-based line number. */
  readonly line: number
  /** The offending line, trimmed and truncated. */
  readonly text: string
}

/**
 * Find old-name spellings in one file's text.
 * @param file - repository-relative path.
 * @param text - file contents.
 * @returns every offending line; empty for an allowed path.
 */
export function findRenameResidue(file: string, text: string): RenameResidue[] {
  if (RESIDUE_ALLOWED_PATHS.some(pattern => pattern.test(file))) return []
  const found: RenameResidue[] = []
  text.split('\n').forEach((raw, index) => {
    let line = raw.replace(OPAQUE_TOKEN, token => /[0-9+/]/.test(token) ? '' : token)
    for (const token of RESIDUE_ALLOWED_TOKENS) line = line.replace(token, '')
    if (RESIDUE_PATTERNS.some(pattern => pattern.test(line))) found.push({ file, line: index + 1, text: raw.trim().slice(0, 160) })
  })
  return found
}

function main(): void {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 1 << 28 }).toString().split('\0').filter(Boolean)
  const residue: RenameResidue[] = []
  for (const file of files) {
    if (RESIDUE_ALLOWED_PATHS.some(pattern => pattern.test(file))) continue
    let buffer: Buffer
    try { buffer = readFileSync(resolve(root, file)) } catch (error) {
      // A tracked path deleted in the working tree has no text to check.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    if (buffer.includes(0)) continue
    residue.push(...findRenameResidue(file, buffer.toString('utf8')))
  }
  if (residue.length === 0) {
    console.log('rename residue: ok')
    return
  }
  for (const item of residue.slice(0, 200)) console.error(`${item.file}:${item.line}: ${item.text}`)
  console.error(`rename residue: ${residue.length} line(s) still use the pre-SQUID name; see specs/client/0007-rename-to-squid.md`)
  process.exitCode = 1
}

if (import.meta.main) main()
