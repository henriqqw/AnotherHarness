/**
 * "New session from issue…" dialog (specs/workspace/0004). The user pastes an
 * issue URL and presses Fetch issue; only that press reaches GitHub, through
 * the Host's `gh`. Start session seeds a new Session's first prompt with the
 * issue URL, title, and body; the result is kept only while the dialog is open.
 */

import { useEffect, useRef, useState } from 'react'
import { Button, Input, Modal, PixelSpinner, Tag } from '@squidharness/squid-client-ui-primitives'
import type { WorkspaceId, WorkspaceIssue } from '@squidharness/squid-api-workspace-controller/client'
import type { GitHubFailure, WorkspaceBrowserProps } from '../contract/slots.ts'
import { githubFailureText, isIssueUrl } from './github-text.ts'
import css from './GitHub.module.css'

type Translate = WorkspaceBrowserProps['t']

type IssueState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'fetching' }
  | { readonly phase: 'preview'; readonly issue: WorkspaceIssue }
  | { readonly phase: 'error'; readonly failure: GitHubFailure }

/**
 * Compose the first prompt for a Session started from an issue.
 * @param issue - fetched issue.
 * @param t - workspace dictionary.
 * @returns the URL, title, and body as one plain-text prompt.
 */
export function issuePrompt(issue: WorkspaceIssue, t: Translate): string {
  const header = t('issue.prompt', { number: issue.number, title: issue.title, url: issue.url })
  const body = issue.body.trim()
  return body === '' ? header : `${header}\n\n${body}`
}

/**
 * Render the issue dialog for one Workspace.
 * @param props.workspaceId - Workspace the Session starts in.
 * @param props.fetchIssue - Host issue fetch; called only from the Fetch issue press.
 * @param props.onStart - start the Session with the composed first prompt.
 * @param props.onClose - dismiss without starting.
 * @param props.t - workspace dictionary.
 * @returns the open modal.
 */
export function IssueSessionDialog({ workspaceId, fetchIssue, onStart, onClose, t }: {
  workspaceId: WorkspaceId
  fetchIssue: WorkspaceBrowserProps['fetchIssue']
  onStart: (prompt: string) => void
  onClose: () => void
  t: Translate
}) {
  const [url, setUrl] = useState('')
  const [state, setState] = useState<IssueState>({ phase: 'idle' })
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => { request.current?.abort() }, [])

  const fetching = state.phase === 'fetching'
  const fetch = () => {
    if (fetching || url.trim() === '') return
    // The URL is checked before any call, so a typo never leaves the machine.
    if (!isIssueUrl(url)) {
      setState({ phase: 'error', failure: { kind: 'invalid-url' } })
      return
    }
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setState({ phase: 'fetching' })
    void fetchIssue(workspaceId, url.trim(), controller.signal).then((result) => {
      if (controller.signal.aborted) return
      setState(result.ok ? { phase: 'preview', issue: result.value } : { phase: 'error', failure: result.failure })
    })
  }
  const start = () => {
    if (state.phase !== 'preview') return
    onStart(issuePrompt(state.issue, t))
  }

  return (
    <Modal
      open
      onClose={onClose}
      closeLabel={t('close')}
      title={t('issue.title')}
      footer={(
        <>
          <Button variant="outline" onClick={onClose}>{t('cancel')}</Button>
          {state.phase === 'preview'
            ? <Button variant="primary" onClick={start}>{t('issue.start')}</Button>
            : <Button variant="primary" disabled={fetching || url.trim() === ''} onClick={fetch}>{t('issue.fetch')}</Button>}
        </>
      )}
    >
      <Input
        value={url}
        aria-label={t('issue.field')}
        placeholder={t('issue.placeholder')}
        data-modal-autofocus
        disabled={fetching}
        onChange={(e) => {
          setUrl(e.target.value)
          if (state.phase !== 'idle') setState({ phase: 'idle' })
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          e.preventDefault()
          if (state.phase === 'preview') start()
          else fetch()
        }}
      />
      <p className={css.hint}>{t('issue.hint')}</p>
      {fetching && (
        <div className={css.status} role="status">
          <PixelSpinner />
          <span>{t('issue.fetching')}</span>
        </div>
      )}
      {state.phase === 'error' && <div className={css.error} role="alert">{githubFailureText(state.failure, t)}</div>}
      {state.phase === 'preview' && (
        <section className={css.preview} aria-label={t('issue.preview')}>
          <div className={css.previewHead}>
            <span className={css.issueNumber}>{`#${state.issue.number}`}</span>
            <span className={css.issueTitle}>{state.issue.title}</span>
            <Tag tone={state.issue.state === 'OPEN' ? 'info' : 'outline'}>{state.issue.state.toLowerCase()}</Tag>
          </div>
          <div className={css.issueBody}>{state.issue.body.trim() === '' ? t('issue.emptyBody') : state.issue.body}</div>
        </section>
      )}
    </Modal>
  )
}
