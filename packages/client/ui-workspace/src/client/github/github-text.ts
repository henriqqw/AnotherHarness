/** Shared GitHub helpers for the issue dialog and the pull request check: URL check, failure copy, and result folding. */

import { assertNever } from '@squidharness/squid-util-values'
import type { WorkspaceGitHubError } from '@squidharness/squid-api-workspace-controller/client'
import type { GitHubFailure, GitHubResult, WorkspaceBrowserProps } from '../contract/slots.ts'

const ISSUE_URL = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/issues\/\d+\/?$/

/**
 * Check pasted text before any request: the same form the Host accepts.
 * @param url - pasted text.
 * @returns whether it is a `https://github.com/<owner>/<repo>/issues/<number>` URL.
 */
export function isIssueUrl(url: string): boolean {
  return ISSUE_URL.test(url.trim())
}

/**
 * Explain a GitHub failure, including how to install or sign in to `gh`.
 * @param failure - failure kind.
 * @param t - workspace dictionary.
 * @returns the localized explanation.
 */
export function githubFailureText(failure: GitHubFailure, t: WorkspaceBrowserProps['t']): string {
  switch (failure.kind) {
    case 'missing':
      return t('github.missing')
    case 'signed-out':
      return t('github.signedOut')
    case 'invalid-url':
      return t('github.invalidUrl')
    case 'failed':
      return t('github.failed', { message: failure.message })
    /* v8 ignore next 2 -- closed-union backstop */
    default:
      return assertNever(failure)
  }
}

/**
 * Fold a GitHub call's refusal into its user-facing failure kind. The class
 * identity check goes by name: client plugin bundles do not share error-class identity.
 * @param call - the pending Workspace Controller GitHub call.
 * @returns the value, or the failure the dialog or hover card explains.
 */
export async function githubResult<T>(call: Promise<T>): Promise<GitHubResult<T>> {
  try {
    return { ok: true, value: await call }
  } catch (reason) {
    return { ok: false, failure: githubFailure(reason) }
  }
}

function githubFailure(reason: unknown): GitHubFailure {
  if (!(reason instanceof Error) || reason.name !== 'WorkspaceGitHubError') {
    return { kind: 'failed', message: reason instanceof Error ? reason.message : String(reason) }
  }
  const { rpcError } = reason as WorkspaceGitHubError
  switch (rpcError.code) {
    case 'workspace/github-unavailable':
      return { kind: rpcError.details.reason }
    case 'workspace/issue-url-invalid':
      return { kind: 'invalid-url' }
    default:
      return { kind: 'failed', message: rpcError.message }
  }
}
