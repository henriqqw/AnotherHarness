/**
 * Pure types of the GitHub connector: the `githubConnector` Remote request
 * and result fields, its failure codes, and the `github-connector/changed`
 * Host event. Free of Host-side values, so Client code names them through the
 * package's `./client` export.
 *
 * @module @squidharness/squid-api-github-connector/types
 */

/** The only GitHub host the connector signs in to. */
export type GitHubHost = 'github.com'

/** The account the GitHub CLI is signed in with on github.com, read from its local configuration. */
export interface GitHubAccount {
  /** GitHub login (user name). */
  readonly login: string
  /** Host the account belongs to. */
  readonly host: GitHubHost
  /** Protocol `git` uses for github.com remotes (`https` or `ssh`), when the CLI records one. */
  readonly gitProtocol: string | null
}

/**
 * What the connector knows about the GitHub CLI on this machine. Every field
 * comes from local commands (`gh --version`, `gh config get`); reading it
 * sends nothing to GitHub.
 */
export type GitHubConnectorStatus =
  | {
    /** No GitHub CLI executable was found under the configured command. */
    readonly cli: 'missing'
  }
  | {
    readonly cli: 'available'
    /** Version the CLI reports, such as `2.62.0`; empty when it reports none. */
    readonly version: string
    /** The signed-in github.com account, or null when the CLI is signed out. */
    readonly account: GitHubAccount | null
    /** OAuth scopes a sign-in through the connector requests and a token needs. */
    readonly loginScopes: readonly string[]
  }

/** Why a sign-in through the connector ended without a connected account. */
export type GitHubLoginFailureReason =
  /** No GitHub CLI executable was found. */
  | 'cli-missing'
  /** The CLI refused or abandoned the sign-in. */
  | 'login-failed'
  /** The sign-in succeeded, but `gh auth setup-git` failed, so `git push` may not authenticate. */
  | 'git-setup-failed'
  /** The device code expired before the user authorized it. */
  | 'timeout'

/** One step of a browser (device-code) sign-in, in the order the stream yields them. */
export type GitHubBrowserLoginEvent =
  | {
    /** The user enters `code` at `url` to authorize the CLI. */
    readonly kind: 'code'
    /** One-time device code, such as `ABCD-1234`. */
    readonly code: string
    /** The github.com device authorization page. */
    readonly url: string
  }
  | {
    /** The CLI is signed in and `git` authenticates through it; the stream ends. */
    readonly kind: 'connected'
    readonly account: GitHubAccount
  }
  | {
    /** The sign-in ended without a connected account; the stream ends. */
    readonly kind: 'failed'
    readonly reason: GitHubLoginFailureReason
    /** The CLI's own message with any token removed; empty when it printed none. */
    readonly message: string
  }

declare module '@squidharness/squid-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** No GitHub CLI executable was found under the configured command. */
    'github/cli-missing': Record<string, never>
    /** The CLI refused the token or the sign-in; the message is the CLI's own with the token removed. */
    'github/login-failed': Record<string, never>
    /** The CLI signed in, but `gh auth setup-git` failed. */
    'github/git-setup-failed': Record<string, never>
    /** The CLI could not sign the account out. */
    'github/logout-failed': Record<string, never>
  }
}

declare module '@squidharness/cordis' {
  interface Events {
    /**
     * The GitHub CLI was signed in or out through the connector; clients re-read the status.
     * @mode emit
     */
    'github-connector/changed'(): void
  }
}
