/**
 * Browser-safe vocabulary of the skill catalog: source entries, source
 * listings, reviews, installed-skill views, Remote requests and failure codes,
 * and the `skill-catalog/changed` Host event.
 * @module @squidharness/squid-skill-catalog/types
 */
import type { Branded } from '@squidharness/squid-brand'
import type {} from '@squidharness/cordis'
import type {} from '@squidharness/squid-typert-protocol'

/** Host-assigned identity of one skill source, matching `^[a-z0-9][a-z0-9-]{0,63}$`. */
export type SkillSourceId = Branded<'SkillSourceId'>

/** Transport a Git source URL may use; `ssh` covers the scp form and `file` a bare path. */
export type GitProtocol = 'https' | 'ssh' | 'http' | 'git' | 'file'

/** A Git repository followed at a branch, a tag, or the default branch. */
export interface GitSkillSource {
  /** Host-assigned id, derived from the last segment of the URL. */
  readonly id: SkillSourceId
  /** Marks a Git repository source. */
  readonly kind: 'git'
  /** Clone address; credentials belong to the user's Git credential helper, never to this field. */
  readonly url: string
  /** Branch or tag name; omission follows the remote's default branch. */
  readonly ref?: string
}

/** A folder on this machine, scanned in place. */
export interface LocalSkillSource {
  /** Host-assigned id, derived from the last segment of the path. */
  readonly id: SkillSourceId
  /** Marks a folder source. */
  readonly kind: 'local'
  /** Absolute folder path. */
  readonly path: string
}

/** One entry of the `sources` Config field. */
export type SkillSourceConfig = GitSkillSource | LocalSkillSource

/** A `sources` entry as the Config field holds it; its id is checked text, not yet branded. */
export type SkillSourceEntry =
  | (Omit<GitSkillSource, 'id'> & {
    /** Host-assigned id, derived from the last segment of the URL. */
    readonly id: string
  })
  | (Omit<LocalSkillSource, 'id'> & {
    /** Host-assigned id, derived from the last segment of the path. */
    readonly id: string
  })

/** The `addSource` request: a source entry without its Host-assigned id. */
export type SkillSourceRequest =
  | { readonly kind: 'git'; readonly url: string; readonly ref?: string }
  | { readonly kind: 'local'; readonly path: string }

/** Why a source entry was refused. */
export type SkillSourceRejection =
  | 'protocol-not-allowed' | 'transport-syntax' | 'option-like' | 'user-info'
  | 'invalid-ref' | 'relative-path' | 'path-not-found' | 'duplicate'

/** Why a bundle found in a source cannot be previewed or installed. */
export type SkillBundleReason =
  | 'frontmatter-missing' | 'frontmatter-invalid' | 'name-invalid' | 'name-duplicate'
  | 'symbolic-link' | 'submodule' | 'special-file' | 'too-many-files' | 'too-large'

/**
 * A valid bundle compared with the ledger: `absent` (no installed skill has the
 * name), `installed` (installed from this source with the same tree hash),
 * `update` (installed from this source with another tree hash), or
 * `name-taken` (installed from another source).
 */
export type SkillBundleState = 'absent' | 'installed' | 'update' | 'name-taken'

/** The failure of a source's latest refresh attempt. */
export interface SkillRefreshError {
  /** Remote failure code the refresh raised. */
  readonly code: string
  /** Human diagnostic, including bounded Git output for `skill-catalog/git-failed`. */
  readonly message: string
  /** ISO-8601 instant of the failed attempt. */
  readonly failedAt: string
}

/** Refresh record of one source: the last successful refresh and the latest attempt's failure. */
export interface SkillSourceRefresh {
  /** ISO-8601 instant of the last successful refresh; absent while never refreshed. */
  readonly refreshedAt?: string
  /** Commit that `git rev-parse HEAD` reported for the last successful clone of a Git source. */
  readonly commit?: string
  /** Failure of the latest attempt; absent when the latest attempt succeeded. */
  readonly error?: SkillRefreshError
}

/** One valid bundle of a source listing. */
export interface SkillBundleView {
  readonly name: string
  readonly description: string
  /** Bundle directory relative to the source root, `/`-separated; `.` for the root itself. */
  readonly path: string
  /** Regular-file count. */
  readonly files: number
  /** Total file bytes. */
  readonly bytes: number
  /** Tree hash over every file's path, executable bit, and SHA-256. */
  readonly treeHash: string
  readonly state: SkillBundleState
}

/** One bundle the listing refuses. */
export interface SkillInvalidBundleView {
  /** Bundle directory relative to the source root, `/`-separated; `.` for the root itself. */
  readonly path: string
  /** Frontmatter name when it parsed. */
  readonly name?: string
  /** First reason in the order of {@link SkillBundleReason}'s safety checks, then the frontmatter checks. */
  readonly reason: SkillBundleReason
}

/** Why a source has no listing right now. */
export interface SkillSourceUnavailable {
  /**
   * `skill-catalog/invalid-source` for an entry this Host refuses or a missing folder,
   * `skill-catalog/refresh-required` for a clone without its listing metadata.
   */
  readonly code: 'skill-catalog/invalid-source' | 'skill-catalog/refresh-required'
  readonly message: string
}

/** One source with its refresh record and the listing of its last scan. */
export interface SkillSourceView {
  readonly source: SkillSourceConfig
  readonly refresh: SkillSourceRefresh
  /** Valid bundles in name order. */
  readonly bundles: readonly SkillBundleView[]
  /** Refused bundles in path order. */
  readonly invalid: readonly SkillInvalidBundleView[]
  /** Present when the source cannot be listed. */
  readonly unavailable?: SkillSourceUnavailable
}

/** One file of a review. */
export interface SkillReviewFile {
  /** Path relative to the bundle, `/`-separated. */
  readonly path: string
  readonly bytes: number
  readonly sha256: string
  readonly executable: boolean
  /** Executable bit, a `#!` first line, or a script or native-binary extension. */
  readonly script: boolean
  /** Holds a NUL byte or is not valid UTF-8, so it has no text view. */
  readonly binary: boolean
}

/** Everything a person reviews before an install. */
export interface SkillReview {
  readonly sourceId: SkillSourceId
  readonly name: string
  /** Source commit for a Git source. */
  readonly commit?: string
  /** Hash `installSkill` requires; any changed byte, path, or executable bit changes it. */
  readonly treeHash: string
  /** Every file in path order. */
  readonly files: readonly SkillReviewFile[]
}

/** Where an installed skill came from. */
export type InstalledSkillOrigin =
  | { readonly kind: 'git'; readonly url: string; readonly ref?: string; readonly commit: string }
  | { readonly kind: 'local'; readonly path: string }

/** One file the ledger records for an installed skill. */
export interface InstalledSkillFile {
  readonly path: string
  readonly bytes: number
  readonly sha256: string
  readonly executable: boolean
}

/** A view of the agents that resolve another skill for an installed skill's name. */
export interface SkillShadow {
  /** `global` or the id of the agent preset whose view the winner came from. */
  readonly view: string
  /** Discovery source of the winning skill, such as `user-squid`. */
  readonly source: string
  /** Provider of the winning skill, such as `filesystem`. */
  readonly provider: string
}

/** One ledger entry with its integrity status. */
export interface InstalledSkillView {
  readonly name: string
  readonly sourceId: SkillSourceId
  /** The source id is no longer in Config. */
  readonly sourceRemoved: boolean
  readonly origin: InstalledSkillOrigin
  readonly treeHash: string
  readonly files: readonly InstalledSkillFile[]
  readonly description: string
  readonly whenToUse?: string
  readonly invocation: { readonly modelInvocable: boolean; readonly userInvocable: boolean }
  /** ISO-8601 install instant. */
  readonly installedAt: string
  readonly enabled: boolean
  /** `modified` while the managed copy differs from the ledger; such a skill is withheld from agents. */
  readonly status: 'ok' | 'modified'
  /** Changed, missing, added, or linked paths of a modified skill. */
  readonly modifiedPaths?: readonly string[]
  /** Views where another skill with this name wins; only `installed()` computes it. */
  readonly shadowedBy?: readonly SkillShadow[]
}

/** Request naming one source. */
export interface SkillSourceTarget {
  readonly sourceId: SkillSourceId
}

/** Request naming one bundle of one source. */
export interface SkillBundleTarget {
  readonly sourceId: SkillSourceId
  readonly name: string
}

/** Install request: the bundle and the tree hash its review showed. */
export interface SkillInstallRequest {
  readonly sourceId: SkillSourceId
  readonly name: string
  readonly treeHash: string
}

/** Request naming one installed skill. */
export interface InstalledSkillTarget {
  readonly name: string
}

/** Enable or disable request. */
export interface SkillEnableRequest {
  readonly name: string
  readonly enabled: boolean
}

/** File view request; `path` defaults to `SKILL.md`. */
export interface SkillFileRequest {
  readonly target: { readonly kind: 'installed'; readonly name: string } | { readonly kind: 'source'; readonly sourceId: SkillSourceId; readonly name: string }
  readonly path?: string
}

/** One file shown as source text. */
export interface SkillFileView {
  readonly path: string
  readonly bytes: number
  readonly sha256: string
  readonly binary: boolean
  /** UTF-8 text; absent for a binary file. */
  readonly text?: string
}

/** Result of a removal. */
export interface SkillRemoval {
  readonly removed: true
}

declare module '@squidharness/squid-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The source entry is refused; nothing was saved. */
    'skill-catalog/invalid-source': { readonly reason: SkillSourceRejection }
    /** No configured source has that id. */
    'skill-catalog/source-not-found': { readonly sourceId: string }
    /** Git could not be found or started on this machine. */
    'skill-catalog/git-unavailable': {}
    /** Git exited with a failure; `output` holds the last `gitOutputMaxBytes` of its diagnostics. */
    'skill-catalog/git-failed': { readonly exitCode: number | null; readonly output: string }
    /** Git ran longer than `gitTimeoutMs` and was terminated. */
    'skill-catalog/git-timeout': { readonly timeoutMs: number }
    /** The source's last listing has no bundle with that name. */
    'skill-catalog/bundle-not-found': { readonly sourceId: string; readonly name: string }
    /** The bundle is refused for these reasons. */
    'skill-catalog/invalid-bundle': { readonly sourceId: string; readonly name: string; readonly reasons: readonly SkillBundleReason[] }
    /** A file of the bundle changed after its review; nothing was written. */
    'skill-catalog/changed-since-review': { readonly sourceId: string; readonly name: string }
    /** A skill with that name is installed from another source. */
    'skill-catalog/name-taken': { readonly name: string; readonly sourceId: string }
    /** No installed skill has that name. */
    'skill-catalog/skill-not-found': { readonly name: string }
    /** The file path is absolute, contains `..`, or names no file of the bundle. */
    'skill-catalog/path-outside-bundle': { readonly path: string }
  }
}

declare module '@squidharness/cordis' {
  interface Events {
    /**
     * Sources, refresh records, or the installed-skill ledger changed, or an
     * installed skill was newly found modified. Emitted after the change is
     * committed; clients refetch. Listener failures are contained.
     * @mode emit
     */
    'skill-catalog/changed'(): void
  }
}
