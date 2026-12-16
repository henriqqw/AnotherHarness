/**
 * "Check pull request" in the Workspace hover card (specs/workspace/0004).
 * Nothing is requested until the press; the answer lives only while the card
 * stays open.
 */

import { useEffect, useRef, useState } from 'react'
import { PixelSpinner } from '@squidharness/squid-client-ui-primitives'
import type { WorkspacePullRequestValue } from '@squidharness/squid-api-workspace-controller/client'
import type { GitHubResult, WorkspaceBrowserProps } from '../contract/slots.ts'
import { githubFailureText } from './github-text.ts'
import css from './GitHub.module.css'

type CheckState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'checking' }
  | { readonly phase: 'done'; readonly result: GitHubResult<WorkspacePullRequestValue> }

/**
 * Render the check button, then its answer.
 * @param props.lookup - Host pull request lookup; called only from the press.
 * @param props.t - workspace dictionary.
 * @returns the button, a status, or the `[PR #n open]` chip.
 */
export function PullRequestCheck({ lookup, t }: {
  lookup: (signal: AbortSignal) => Promise<GitHubResult<WorkspacePullRequestValue>>
  t: WorkspaceBrowserProps['t']
}) {
  const [state, setState] = useState<CheckState>({ phase: 'idle' })
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => { request.current?.abort() }, [])

  if (state.phase === 'idle') {
    return (
      <button
        type="button"
        className={css.checkButton}
        // The hover card copies its path on click; this press is its own action.
        onClick={(e) => {
          e.stopPropagation()
          const controller = new AbortController()
          request.current = controller
          setState({ phase: 'checking' })
          void lookup(controller.signal).then((result) => {
            if (!controller.signal.aborted) setState({ phase: 'done', result })
          })
        }}
        onKeyDown={(e) => { e.stopPropagation() }}
      >
        {t('pr.check')}
      </button>
    )
  }
  if (state.phase === 'checking') {
    return (
      <span className={css.status} role="status">
        <PixelSpinner />
        <span>{t('pr.checking')}</span>
      </span>
    )
  }
  const { result } = state
  if (!result.ok) return <span className={css.error} role="alert">{githubFailureText(result.failure, t)}</span>
  const { branch, pullRequest } = result.value
  if (pullRequest !== undefined) {
    return (
      <a
        className={css.prChip}
        href={pullRequest.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t('pr.open.aria', { number: pullRequest.number, title: pullRequest.title })}
        title={pullRequest.title}
        onClick={(e) => { e.stopPropagation() }}
      >
        {t('pr.open', { number: pullRequest.number })}
      </a>
    )
  }
  return <span className={css.prNone} role="status">{t(branch === undefined ? 'pr.noBranch' : 'pr.none')}</span>
}
