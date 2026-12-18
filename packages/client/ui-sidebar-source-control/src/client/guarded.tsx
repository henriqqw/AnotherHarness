/**
 * One Host operation started from a comparison tab, guarded as the list view
 * guards its own: an operation that can run repository commands asks for trust
 * first when the repository has none, a failure is said in one line, and the
 * comparison reads again afterwards. Block and line actions and conflict
 * actions share it.
 */
import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import type { TranslateNS } from '@squidharness/squid-client-ui-slots'
import type { SessionId } from '@squidharness/squid-session/types'
import type { ScmOperation, SourceControlInjected } from './remote.ts'
import { TrustDialog } from './ScmDialogs.tsx'
import type {} from './locales.ts'
import css from './DiffBody.module.css'

/** What a guarded operation needs from its tab. */
export interface GuardedOperationInput {
  readonly sessionId: SessionId | undefined
  readonly operate: SourceControlInjected['operate']
  /** Whether the repository is trusted, from the latest snapshot. */
  readonly trusted: boolean
  /** The repository folder's name, for the trust question. */
  readonly repoName: string
  /** Read the comparison again. */
  readonly reload: () => void
  readonly t: TranslateNS<'sidebarSourceControl'>
}

/** The running state, the starter, and the chrome a tab draws for it. */
export interface GuardedOperation {
  /** An operation is running. */
  readonly busy: boolean
  /**
   * Start an operation, asking for trust first when it needs trust and the repository has none.
   * @param operation - what to run.
   * @param needsTrust - whether the operation can run repository commands.
   * @returns whether it ran and succeeded; false when it failed or waits on the trust question.
   */
  readonly run: (operation: ScmOperation, needsTrust: boolean) => Promise<boolean>
  /** The last failure and the trust question, when open. */
  readonly chrome: ReactNode
}

/**
 * Guard a comparison tab's operations.
 * @param input - the Session, the Host call, the repository's trust and the reload.
 * @returns the starter and its chrome.
 */
export function useGuardedOperation({ sessionId, operate, trusted, repoName, reload, t }: GuardedOperationInput): GuardedOperation {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | undefined>()
  const [waiting, setWaiting] = useState<ScmOperation | undefined>()
  const execute = useCallback(async (operation: ScmOperation): Promise<boolean> => {
    if (sessionId === undefined) return false
    setBusy(true)
    setNote(undefined)
    const result = await operate(sessionId, operation)
    setBusy(false)
    if (!result.ok && result.code === 'scm/untrusted') {
      setWaiting(operation)
      return false
    }
    if (!result.ok) {
      setNote(result.code === 'scm/patch-failed'
        ? t('action.stale')
        : result.code === 'scm/markers-remain' ? t('conflict.markersRemain') : t('action.failed', { message: result.message }))
    }
    reload()
    return result.ok
  }, [sessionId, operate, reload, t])
  const run = useCallback(async (operation: ScmOperation, needsTrust: boolean): Promise<boolean> => {
    if (needsTrust && !trusted) {
      setWaiting(operation)
      return false
    }
    return execute(operation)
  }, [trusted, execute])
  const chrome = (
    <>
      {note !== undefined && <p className={css.selectionNote} role="alert" data-scm-selection-note>{note}</p>}
      {waiting !== undefined && sessionId !== undefined && (
        <TrustDialog name={repoName} t={t} onCancel={() => { setWaiting(undefined) }} onTrust={() => {
          const operation = waiting
          setWaiting(undefined)
          void operate(sessionId, { kind: 'trust' }).then((result) => {
            if (result.ok) void execute(operation)
            else setNote(t('action.failed', { message: result.message }))
          })
        }} />
      )}
    </>
  )
  return { busy, run, chrome }
}
