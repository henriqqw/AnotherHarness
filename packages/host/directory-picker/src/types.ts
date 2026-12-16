/**
 * Client-safe type surface of the directory-picking seam: what one browse level
 * looks like to a caller. Types only — no runtime code, and nothing here reaches
 * a Host-only symbol, so a Client compilation face reads exactly the signatures
 * the Host emits.
 *
 * @module @squidharness/squid-host-directory-picker/types
 */

/** One directory row: a listing child or a breadcrumb ancestor. */
export interface DirectoryEntry {
  /** Base name shown in a browser row (a root crumb carries its full path). */
  name: string
  /** Absolute host path — clients never join path segments themselves. */
  path: string
  /** Hidden by the host platform's convention (dot-prefixed on POSIX); the client owns whether to show it. */
  hidden: boolean
}

/** One directory level plus its ancestry, as a browse backend reports it. */
export interface DirectoryListing {
  /** Absolute path of the listed directory. */
  path: string
  /** The host account's home directory (breadcrumb "Home" rooting). */
  home: string
  /**
   * Ancestor chain from the filesystem root to the listed directory
   * inclusive; every crumb is a jump target (crumb `hidden` is always false).
   */
  crumbs: DirectoryEntry[]
  /** Direct child directories, name-sorted; symlinks to directories included. */
  entries: DirectoryEntry[]
  /**
   * True when the backend cut `entries` at its complete-result bound: the
   * level has more child directories than reported, and the missing rows are
   * the name-sorted tail (hidden rows count toward the bound).
   */
  truncated: boolean
}

/**
 * What one sidebar place is: it selects the place's group, icon, and, for
 * `home`, `desktop`, `documents`, `downloads`, and `root`, its localized label.
 */
export type DirectoryPlaceKind =
  | 'home' | 'desktop' | 'documents' | 'downloads'
  | 'root' | 'drive' | 'network-drive' | 'volume'
  | 'wsl-distribution'

/**
 * Reachability known when the place was discovered: `ready` was checked or is
 * local by construction, `unchecked` was deliberately not probed (network
 * drives, mounted volumes), `unavailable` failed or timed out its probe, and
 * `stopped` is a WSL distribution that opening will start.
 */
export type DirectoryPlaceStatus = 'ready' | 'unchecked' | 'unavailable' | 'stopped'

/** One root the browse dialog's sidebar offers. */
export interface DirectoryPlace {
  /** Group, icon, and label selector. */
  kind: DirectoryPlaceKind
  /** Host label for kinds the client cannot localize (`C:`, a distribution, a volume); empty otherwise. */
  name: string
  /** Absolute host path that `list` accepts. */
  path: string
  /** Reachability at discovery time. */
  status: DirectoryPlaceStatus
}

/** The environment the browse backend runs in, as root discovery classified it. */
export type DirectoryHostKind = 'windows' | 'wsl' | 'macos' | 'linux'

/** Every root the host can reach, in sidebar order within each kind. */
export interface DirectoryPlaces {
  /** Host environment; `wsl` means other distributions are unreachable from this host. */
  host: DirectoryHostKind
  /** Discovered places. */
  places: DirectoryPlace[]
}

/**
 * Why a path is unreachable from this host: the listing did not answer in
 * time, it names another WSL distribution from inside WSL, it is a Windows
 * path on a host that cannot open one, or it is a POSIX path on a Windows
 * host without a WSL distribution.
 */
export type DirectoryUnreachableReason = 'timeout' | 'other-distribution' | 'windows-path' | 'posix-path'
