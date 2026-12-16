// @vitest-environment jsdom
/** Sessions from GitHub issues and the pull request chip (specs/workspace/0004), Client side. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import { en as commonEn } from '@squidharness/squid-client-locale/src/locales/en.ts'
import type { WorkspaceId, WorkspaceIssue, WorkspacePullRequestValue } from '@squidharness/squid-api-workspace-controller/client'
import { WorkspaceGitHubError } from '@squidharness/squid-api-workspace-controller/client'
import type { GitHubResult } from '../src/client/contract/slots.ts'
import { IssueSessionDialog, issuePrompt } from '../src/client/github/IssueSessionDialog.tsx'
import { PullRequestCheck } from '../src/client/github/PullRequestCheck.tsx'
import { githubFailureText, githubResult, isIssueUrl } from '../src/client/github/github-text.ts'
import { ProjectRowItem } from '../src/client/rows/Rows.tsx'
import type { GroupNode } from '../src/client/tree.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en, commonEn) as never
const wid = 'w1' as WorkspaceId
const ISSUE: WorkspaceIssue = {
  url: 'https://github.com/acme/app/issues/12', number: 12, title: 'Chip overflows', body: 'Steps:\n1. open', state: 'OPEN',
}
const PR = { number: 123, title: 'Fix chip', url: 'https://github.com/acme/app/pull/123' }

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => { resolve = settle })
  return { promise, resolve }
}

function dialog(fetchIssue = vi.fn((): Promise<GitHubResult<WorkspaceIssue>> => Promise.resolve({ ok: true, value: ISSUE }))) {
  const onStart = vi.fn()
  const onClose = vi.fn()
  render(<IssueSessionDialog workspaceId={wid} fetchIssue={fetchIssue} onStart={onStart} onClose={onClose} t={t} />)
  return { fetchIssue, onStart, onClose, input: screen.getByRole('textbox', { name: 'Issue URL' }) }
}

const branchGroup: GroupNode = {
  key: 'w1', workspaceId: wid, cwd: '/projects/app', createdAt: 0, label: 'app', git: { kind: 'branch', name: 'topic' },
  sessionCount: 0, expanded: false, containsCurrent: false, sessions: [],
}

describe('New session from issue', () => {
  it('AC-1 offers the action in the Workspace menu', () => {
    const newFromIssue = vi.fn()
    const actions = { rename: vi.fn(), delete: vi.fn(), newFromIssue }
    render(<ProjectRowItem group={branchGroup} onToggle={vi.fn()} onCreate={vi.fn()} actions={actions} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: 'Workspace actions for app' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'New session from issue…' }))
    expect(newFromIssue).toHaveBeenCalledOnce()
  })

  it('AC-1 fetches on confirm, previews the issue, and starts with its URL, title and body as the first prompt', async () => {
    const { fetchIssue, onStart, input } = dialog()
    fireEvent.change(input, { target: { value: ` ${ISSUE.url} ` } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Fetch issue' })) })
    expect(fetchIssue).toHaveBeenCalledWith(wid, ISSUE.url, expect.any(AbortSignal))
    const preview = screen.getByRole('region', { name: 'Issue preview' })
    expect(preview.textContent).toContain('#12')
    expect(preview.textContent).toContain('Chip overflows')
    expect(preview.textContent).toContain('Steps:')
    fireEvent.click(screen.getByRole('button', { name: 'Start session' }))
    expect(onStart).toHaveBeenCalledWith(`GitHub issue #12: Chip overflows\n${ISSUE.url}\n\nSteps:\n1. open`)
    expect(issuePrompt({ ...ISSUE, body: '  ' }, t)).toBe(`GitHub issue #12: Chip overflows\n${ISSUE.url}`)
  })

  it('AC-1 shows progress while fetching, and Enter fetches then starts', async () => {
    const pending = deferred<GitHubResult<WorkspaceIssue>>()
    const { input, onStart } = dialog(vi.fn(() => pending.promise))
    fireEvent.change(input, { target: { value: ISSUE.url } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByRole('status').textContent).toContain('Fetching issue…')
    await act(async () => { pending.resolve({ ok: true, value: { ...ISSUE, body: '' } }) })
    expect(screen.getByText('No description.')).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onStart).toHaveBeenCalledOnce()
  })

  it('AC-2 makes no request before the Fetch press, nor for a pasted text that is not an issue URL', () => {
    const { fetchIssue, input, onClose } = dialog()
    expect(fetchIssue).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Fetch issue' }).hasAttribute('disabled')).toBe(true)
    fireEvent.change(input, { target: { value: 'https://github.com/acme/app/pull/1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Fetch issue' }))
    expect(fetchIssue).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('Paste a GitHub issue URL')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledOnce()
    expect(isIssueUrl(ISSUE.url)).toBe(true)
    expect(isIssueUrl('https://github.com/acme/app/issues/x')).toBe(false)
  })

  it('AC-2 renders a branch Workspace row and opens its hover card without any request', () => {
    vi.useFakeTimers()
    try {
      const lookup = vi.fn()
      render(<ProjectRowItem group={branchGroup} onToggle={vi.fn()} onCreate={vi.fn()} checkPullRequest={lookup} t={t} />)
      fireEvent.pointerEnter(screen.getByRole('treeitem').parentElement as HTMLElement)
      act(() => { vi.advanceTimersByTime(800) })
      expect(screen.getByRole('button', { name: 'Check pull request' })).toBeTruthy()
      expect(lookup).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('AC-4 explains how to install or sign in to gh', async () => {
    const { input } = dialog(vi.fn(() => Promise.resolve<GitHubResult<WorkspaceIssue>>({ ok: false, failure: { kind: 'signed-out' } })))
    fireEvent.change(input, { target: { value: ISSUE.url } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Fetch issue' })) })
    expect(screen.getByRole('alert').textContent).toContain('gh auth login')
    expect(githubFailureText({ kind: 'missing' }, t)).toContain('cli.github.com')
    expect(githubFailureText({ kind: 'failed', message: 'boom' }, t)).toBe('GitHub request failed: boom')
  })

  it('AC-4 folds Host refusals into failure kinds', async () => {
    const refusal = (code: string, details: object) => Promise.reject(new WorkspaceGitHubError({ code, message: `${code} message`, details } as never))
    await expect(githubResult(refusal('workspace/github-unavailable', { reason: 'missing' })))
      .resolves.toEqual({ ok: false, failure: { kind: 'missing' } })
    await expect(githubResult(refusal('workspace/github-unavailable', { reason: 'signed-out' })))
      .resolves.toEqual({ ok: false, failure: { kind: 'signed-out' } })
    await expect(githubResult(refusal('workspace/issue-url-invalid', { url: 'x' })))
      .resolves.toEqual({ ok: false, failure: { kind: 'invalid-url' } })
    await expect(githubResult(refusal('workspace/github-failed', {})))
      .resolves.toEqual({ ok: false, failure: { kind: 'failed', message: 'workspace/github-failed message' } })
    await expect(githubResult(Promise.reject(new Error('carrier lost'))))
      .resolves.toEqual({ ok: false, failure: { kind: 'failed', message: 'carrier lost' } })
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- a carrier may reject with a non-Error value.
    await expect(githubResult(Promise.reject('odd')))
      .resolves.toEqual({ ok: false, failure: { kind: 'failed', message: 'odd' } })
    await expect(githubResult(Promise.resolve(1))).resolves.toEqual({ ok: true, value: 1 })
  })
})

describe('Check pull request', () => {
  function check(result: GitHubResult<WorkspacePullRequestValue>) {
    const pending = deferred<GitHubResult<WorkspacePullRequestValue>>()
    const lookup = vi.fn(() => pending.promise)
    render(<PullRequestCheck lookup={lookup} t={t} />)
    return { lookup, settle: () => act(async () => { pending.resolve(result) }) }
  }

  it('AC-3 shows the open pull request as a [PR #n open] link', async () => {
    const { lookup, settle } = check({ ok: true, value: { branch: 'topic', pullRequest: PR } })
    expect(lookup).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Check pull request' }))
    expect(lookup).toHaveBeenCalledOnce()
    expect(screen.getByRole('status').textContent).toContain('Checking pull request…')
    await settle()
    const link = screen.getByRole('link', { name: 'Pull request #123: Fix chip' })
    expect(link.textContent).toBe('PR #123 open')
    expect(link.getAttribute('href')).toBe(PR.url)
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('AC-3 says "no open PR" for a branch without one, and names a folder off any branch', async () => {
    const none = check({ ok: true, value: { branch: 'topic' } })
    fireEvent.click(screen.getByRole('button', { name: 'Check pull request' }))
    await none.settle()
    expect(screen.getByRole('status').textContent).toBe('no open PR')
    cleanup()
    const detached = check({ ok: true, value: {} })
    fireEvent.click(screen.getByRole('button', { name: 'Check pull request' }))
    await detached.settle()
    expect(screen.getByRole('status').textContent).toBe('not on a branch')
  })

  it('AC-4 explains a missing gh in place of the chip', async () => {
    const { settle } = check({ ok: false, failure: { kind: 'missing' } })
    fireEvent.click(screen.getByRole('button', { name: 'Check pull request' }))
    await settle()
    expect(screen.getByRole('alert').textContent).toContain('not installed')
  })
})
