/** Browser-safe values of the `sourceControl` Remote namespace. */
import type { ScmRepositoryStatus, ScmUnavailable } from '@squidharness/squid-source-control/types'

export type {
  ScmConflict, ScmEntry, ScmGroups, ScmHead, ScmRepositoryStatus, ScmStatus, ScmUnavailable,
} from '@squidharness/squid-source-control/types'

/** One state of a Session workspace's repository, as Source Control views show it. */
export type ScmSnapshot =
  | ScmRepositoryStatus
  | ScmUnavailable
  /** No usable git executable on the Host. */
  | { readonly kind: 'git-missing' }
  /** The read failed; `message` is the Host's explanation. The view keeps following and recovers on the next change. */
  | { readonly kind: 'failed'; readonly message: string }
