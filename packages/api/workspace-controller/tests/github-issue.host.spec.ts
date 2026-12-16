import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@squidharness/cordis'
import type { NativeCommandRunner } from '@squidharness/squid-native-command'
import { WorkspaceId } from '@squidharness/squid-workspace'
import { parseIssueUrl, WorkspaceGitHub } from '../src/github.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function folder(branch?: string): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'squid-github-')))
  roots.push(root)
  if (branch !== undefined) {
    mkdirSync(join(root, '.git'))
    writeFileSync(join(root, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`)
  }
  return root
}

/** A Host context holding one Workspace `w1` at `path`. */
function hostWith(path: string): Context {
  return {
    workspaceRegistry: {
      get: (id: string) => id === 'w1' ? { id, path } : undefined,
    },
  } as never
}

function runner(answer: (args: readonly string[]) => Promise<{ stdout: string; stderr: string }>) {
  return vi.fn<NativeCommandRunner>((_command, args) => answer(args))
}

function failure(code: unknown, stderr = ''): Error {
  return Object.assign(new Error('gh failed'), { code, stdout: '', stderr })
}

const signal = new AbortController().signal
const ISSUE = { number: 12, title: 'Chip overflows', body: 'Steps:\n1. open', state: 'OPEN', url: 'https://github.com/acme/app/issues/12' }

describe('GitHub issue Sessions (specs/workspace/0004)', () => {
  it('AC-1: fetches the issue by URL with the user\'s gh in the Workspace directory', async () => {
    const path = folder()
    const run = runner(() => Promise.resolve({ stdout: JSON.stringify(ISSUE), stderr: '' }))
    const github = new WorkspaceGitHub(hostWith(path), run)

    await expect(github.fetchIssue({ workspaceId: WorkspaceId('w1'), url: ` ${ISSUE.url}/ ` }, signal))
      .resolves.toEqual({ issue: ISSUE })
    expect(run).toHaveBeenCalledOnce()
    const [command, args, , window, options] = run.mock.calls[0]!
    expect(command).toBe('gh')
    expect(args).toEqual(['issue', 'view', '12', '--repo', 'acme/app', '--json', 'number,title,body,state,url'])
    expect(window).toBe('hidden')
    expect(options?.cwd).toBe(path)
    expect(options?.env).toMatchObject({ GH_NO_UPDATE_NOTIFIER: '1', GH_PROMPT_DISABLED: '1' })

    run.mockImplementationOnce(() => Promise.resolve({ stdout: JSON.stringify({ ...ISSUE, body: null }), stderr: '' }))
    await expect(github.fetchIssue({ workspaceId: WorkspaceId('w1'), url: ISSUE.url }, signal))
      .resolves.toMatchObject({ issue: { body: '' } })
  })

  it('AC-2: makes no request without an explicit call, nor for an invalid URL or unknown Workspace', async () => {
    const run = runner(() => Promise.resolve({ stdout: '[]', stderr: '' }))
    const github = new WorkspaceGitHub(hostWith(folder('main')), run)
    expect(run).not.toHaveBeenCalled()

    await expect(github.fetchIssue({ workspaceId: WorkspaceId('w1'), url: 'https://example.com/acme/app/issues/1' }, signal))
      .rejects.toMatchObject({ code: 'workspace/issue-url-invalid' })
    await expect(github.fetchIssue({ workspaceId: WorkspaceId('w1'), url: 'https://github.com/acme/app/pull/1' }, signal))
      .rejects.toMatchObject({ code: 'workspace/issue-url-invalid' })
    await expect(github.fetchIssue({ workspaceId: WorkspaceId('nope'), url: ISSUE.url }, signal))
      .rejects.toMatchObject({ code: 'workspace/not-found' })
    await expect(github.lookupPullRequest({ workspaceId: WorkspaceId('nope') }, signal))
      .rejects.toMatchObject({ code: 'workspace/not-found' })
    expect(run).not.toHaveBeenCalled()

    expect(parseIssueUrl('https://github.com/acme/app/issues/7')).toEqual({ repository: 'acme/app', number: '7' })
    expect(parseIssueUrl('https://github.com/acme/app/issues/7?x=1')).toBeUndefined()
  })

  it('AC-3: reports the open pull request for the branch, or none', async () => {
    const path = folder('feature/chip')
    const pr = { number: 123, title: 'Fix chip', url: 'https://github.com/acme/app/pull/123' }
    const run = runner(() => Promise.resolve({ stdout: JSON.stringify([pr]), stderr: '' }))
    const github = new WorkspaceGitHub(hostWith(path), run)

    await expect(github.lookupPullRequest({ workspaceId: WorkspaceId('w1') }, signal))
      .resolves.toEqual({ branch: 'feature/chip', pullRequest: pr })
    expect(run.mock.calls[0]![1]).toEqual([
      'pr', 'list', '--head', 'feature/chip', '--state', 'open', '--json', 'number,title,url', '--limit', '1',
    ])
    expect(run.mock.calls[0]![4]?.cwd).toBe(path)

    run.mockImplementationOnce(() => Promise.resolve({ stdout: '[]', stderr: '' }))
    await expect(github.lookupPullRequest({ workspaceId: WorkspaceId('w1') }, signal))
      .resolves.toEqual({ branch: 'feature/chip' })

    // Not on a branch: nothing to look up, and no request.
    const plain = new WorkspaceGitHub(hostWith(folder()), run)
    run.mockClear()
    await expect(plain.lookupPullRequest({ workspaceId: WorkspaceId('w1') }, signal)).resolves.toEqual({})
    expect(run).not.toHaveBeenCalled()
  })

  it('AC-4: explains a missing or signed-out gh after one local attempt and nothing else', async () => {
    const path = folder('main')
    const missing = runner(() => Promise.reject(failure('ENOENT')))
    await expect(new WorkspaceGitHub(hostWith(path), missing).fetchIssue({ workspaceId: WorkspaceId('w1'), url: ISSUE.url }, signal))
      .rejects.toMatchObject({ code: 'workspace/github-unavailable', details: { reason: 'missing' } })
    expect(missing).toHaveBeenCalledOnce()

    const signedOut = runner(() => Promise.reject(failure(4, 'To get started with GitHub CLI, please run:  gh auth login')))
    await expect(new WorkspaceGitHub(hostWith(path), signedOut).lookupPullRequest({ workspaceId: WorkspaceId('w1') }, signal))
      .rejects.toMatchObject({ code: 'workspace/github-unavailable', details: { reason: 'signed-out' } })
    expect(signedOut).toHaveBeenCalledOnce()

    const olderGh = runner(() => Promise.reject(failure(1, 'run gh auth login to authenticate')))
    await expect(new WorkspaceGitHub(hostWith(path), olderGh).lookupPullRequest({ workspaceId: WorkspaceId('w1') }, signal))
      .rejects.toMatchObject({ details: { reason: 'signed-out' } })
  })

  it('maps other gh failures and unreadable output to github-failed', async () => {
    const path = folder('main')
    const cases: [NativeCommandRunner, string][] = [
      [runner(() => Promise.reject(failure(1, 'GraphQL: Could not resolve to an issue\nmore'))), 'GraphQL: Could not resolve to an issue'],
      [runner(() => Promise.reject(failure(1))), 'gh failed'],
      [runner(() => Promise.reject(new Error('plain'))), 'gh failed'],
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- a runner may reject with a non-Error value.
      [runner(() => Promise.reject('not an error')), 'gh failed'],
      [runner(() => Promise.resolve({ stdout: 'not json', stderr: '' })), 'gh returned unreadable output'],
      [runner(() => Promise.resolve({ stdout: '{"number":"x"}', stderr: '' })), 'gh returned unexpected output'],
    ]
    for (const [run, message] of cases) {
      await expect(new WorkspaceGitHub(hostWith(path), run).fetchIssue({ workspaceId: WorkspaceId('w1'), url: ISSUE.url }, signal))
        .rejects.toMatchObject({ code: 'workspace/github-failed', message })
    }
  })
})
