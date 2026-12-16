/**
 * GitHub issue fetch and pull request lookup for a Workspace (specs/workspace/0004).
 * Both run the user's own `gh` login, only when a Remote call asks for them:
 * nothing here polls or runs at startup. Results are not cached.
 */

import type { Context } from '@squidharness/cordis'
import { runNativeCommand, type NativeCommandRunner } from '@squidharness/squid-native-command'
import { RemoteError } from '@squidharness/squid-typert-protocol'
import { WorkspaceId } from '@squidharness/squid-workspace'
import { z } from 'zod'
import { readWorkspaceGitState } from './git-head.ts'
import type {
  WorkspaceGitHubUnavailableReason,
  WorkspaceIssueFetchRequest,
  WorkspaceIssueValue,
  WorkspacePullRequestLookupRequest,
  WorkspacePullRequestValue,
} from './types.ts'

/** Longest one `gh` call may run before it is cancelled. */
const GH_TIMEOUT_MS = 30_000

/** `gh` exits with this code when the command needs a login it does not have. */
const GH_EXIT_AUTH_REQUIRED = 4

const ISSUE_URL = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/issues\/(\d+)\/?$/

const issueJson = z.object({
  number: z.number().int(),
  title: z.string(),
  body: z.string().nullable(),
  state: z.string(),
  url: z.string(),
})

const pullRequestsJson = z.array(z.object({
  number: z.number().int(),
  title: z.string(),
  url: z.string(),
}))

/**
 * Parse a pasted GitHub issue URL.
 * @param url - user-pasted text.
 * @returns repository slug and issue number, or undefined for any other text.
 */
export function parseIssueUrl(url: string): { readonly repository: string; readonly number: string } | undefined {
  const [, owner, repo, number] = ISSUE_URL.exec(url.trim()) ?? []
  if (owner === undefined || repo === undefined || number === undefined) return undefined
  return { repository: `${owner}/${repo}`, number }
}

/** Runs `gh` for explicit Workspace GitHub calls. */
export class WorkspaceGitHub {
  /**
   * @param ctx - Host context containing the Workspace registry.
   * @param run - command boundary; the shell-free native runner by default.
   */
  constructor(
    private readonly ctx: Context,
    private readonly run: NativeCommandRunner = runNativeCommand,
  ) {}

  /**
   * Fetch one issue by URL. The repository comes from the URL, so `gh` does not consult the folder's git remotes.
   * @param request - Workspace and pasted issue URL.
   * @param signal - caller lifetime.
   * @returns the issue title, body, state, and canonical URL.
   */
  async fetchIssue(request: WorkspaceIssueFetchRequest, signal: AbortSignal): Promise<WorkspaceIssueValue> {
    const parsed = parseIssueUrl(request.url)
    if (parsed === undefined) {
      throw new RemoteError('workspace/issue-url-invalid', 'not a GitHub issue URL', { url: request.url })
    }
    const path = this.workspacePath(request.workspaceId)
    const stdout = await this.gh([
      'issue', 'view', parsed.number, '--repo', parsed.repository, '--json', 'number,title,body,state,url',
    ], path, signal)
    const issue = parseOutput(issueJson, stdout)
    return { issue: { ...issue, body: issue.body ?? '' } }
  }

  /**
   * Look up the open pull request whose head is the Workspace's current branch.
   * @param request - Workspace identity.
   * @param signal - caller lifetime.
   * @returns the branch and its open pull request; no `gh` call when the folder is not on a branch.
   */
  async lookupPullRequest(
    request: WorkspacePullRequestLookupRequest,
    signal: AbortSignal,
  ): Promise<WorkspacePullRequestValue> {
    const path = this.workspacePath(request.workspaceId)
    const git = await readWorkspaceGitState(path)
    if (git?.kind !== 'branch') return {}
    const stdout = await this.gh([
      'pr', 'list', '--head', git.name, '--state', 'open', '--json', 'number,title,url', '--limit', '1',
    ], path, signal)
    const [pullRequest] = parseOutput(pullRequestsJson, stdout)
    return { branch: git.name, ...(pullRequest === undefined ? {} : { pullRequest }) }
  }

  private workspacePath(workspaceId: WorkspaceId): string {
    const workspace = this.ctx.workspaceRegistry.get(WorkspaceId(workspaceId))
    if (workspace === undefined) {
      throw new RemoteError('workspace/not-found', `Workspace "${workspaceId}" not found`, { workspaceId })
    }
    return workspace.path
  }

  private async gh(args: readonly string[], cwd: string, signal: AbortSignal): Promise<string> {
    try {
      const { stdout } = await this.run('gh', args, AbortSignal.any([signal, AbortSignal.timeout(GH_TIMEOUT_MS)]), 'hidden', {
        cwd,
        env: {
          ...process.env,
          // No update check, prompt, or color: the call makes only the request the user asked for.
          GH_NO_UPDATE_NOTIFIER: '1',
          GH_NO_EXTENSION_UPDATE_NOTIFIER: '1',
          GH_PROMPT_DISABLED: '1',
          DO_NOT_TRACK: '1',
          NO_COLOR: '1',
        },
      })
      return stdout
    } catch (error) {
      throw ghFailure(error)
    }
  }
}

function ghFailure(error: unknown): RemoteError {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  const stderr = error instanceof Error && 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : ''
  const unavailable = (reason: WorkspaceGitHubUnavailableReason, message: string): RemoteError =>
    new RemoteError('workspace/github-unavailable', message, { reason }, { cause: error })
  if (code === 'ENOENT') return unavailable('missing', 'the GitHub CLI (gh) is not installed')
  if (code === GH_EXIT_AUTH_REQUIRED || /gh auth login/.test(stderr)) {
    return unavailable('signed-out', 'the GitHub CLI (gh) is not signed in')
  }
  const detail = stderr.trim().split(/\r?\n/)[0] ?? ''
  return new RemoteError('workspace/github-failed', detail === '' ? 'gh failed' : detail, {}, { cause: error })
}

function parseOutput<T>(schema: z.ZodType<T>, stdout: string): T {
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch (error) {
    throw new RemoteError('workspace/github-failed', 'gh returned unreadable output', {}, { cause: error })
  }
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new RemoteError('workspace/github-failed', 'gh returned unexpected output', {})
  return parsed.data
}
