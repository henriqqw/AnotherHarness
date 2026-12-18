/**
 * The Source Control view's dialogs: one confirmation shape for discard, stage
 * all and commit, and undo; the trust question asked before the first
 * operation that can run repository commands; and the remote choice when a
 * branch is published to a repository with more than one remote.
 */
import type { ReactNode } from 'react'
import type { TranslateNS } from '@squidharness/squid-client-ui-slots'
import { Button, Modal } from '@squidharness/squid-client-ui-primitives'
import type {} from './locales.ts'
import css from './SourceControlBody.module.css'

type T = TranslateNS<'sidebarSourceControl'>

/** Props of a confirmation. */
export interface ConfirmDialogProps {
  readonly title: string
  readonly description: string
  readonly confirmLabel: string
  /** Paint the confirm button as destructive. */
  readonly danger?: boolean
  readonly onConfirm: () => void
  readonly onCancel: () => void
  readonly t: T
}

/**
 * A question with Cancel and one confirming answer.
 * @param props - copy, answers and callbacks.
 * @returns the modal.
 */
export function ConfirmDialog({ title, description, confirmLabel, danger = false, onConfirm, onCancel, t }: ConfirmDialogProps): ReactNode {
  return (
    <Modal open onClose={onCancel} title={title} description={description} closeLabel={t('dialog.cancel')}
      footer={<>
        <Button onClick={onCancel} data-scm-dialog-cancel>{t('dialog.cancel')}</Button>
        <Button variant="primary" className={danger ? css.dangerButton : undefined} data-scm-dialog-confirm data-modal-autofocus
          onClick={onConfirm}>{confirmLabel}</Button>
      </>} />
  )
}

/**
 * The trust question: repository commands (hooks, filters) can run during the
 * operation, so the user decides once per workspace.
 * @param props - the workspace name, callbacks and copy.
 * @param props.name - the repository folder's name.
 * @param props.onTrust - record trust and run the waiting operation.
 * @param props.onCancel - leave the repository read-only.
 * @param props.t - namespace-bound translate.
 * @returns the modal.
 */
export function TrustDialog({ name, onTrust, onCancel, t }: {
  readonly name: string
  readonly onTrust: () => void
  readonly onCancel: () => void
  readonly t: T
}): ReactNode {
  return (
    <ConfirmDialog title={t('trust.title')} description={t('trust.description', { name })} confirmLabel={t('trust.confirm')}
      onConfirm={onTrust} onCancel={onCancel} t={t} />
  )
}

/**
 * Pick the remote a branch is published to.
 * @param props - the remotes, the branch, callbacks and copy.
 * @param props.branch - the branch being published.
 * @param props.remotes - the repository's remotes.
 * @param props.onPick - publish to one remote.
 * @param props.onCancel - close without publishing.
 * @param props.t - namespace-bound translate.
 * @returns the modal.
 */
export function PublishDialog({ branch, remotes, onPick, onCancel, t }: {
  readonly branch: string
  readonly remotes: readonly string[]
  readonly onPick: (remote: string) => void
  readonly onCancel: () => void
  readonly t: T
}): ReactNode {
  return (
    <Modal open onClose={onCancel} title={t('publish.title', { branch })} description={t('publish.description')}
      closeLabel={t('dialog.cancel')} footer={<Button onClick={onCancel}>{t('dialog.cancel')}</Button>}>
      <div className={css.choiceList} role="list">
        {remotes.map(remote => (
          <button key={remote} type="button" role="listitem" className={css.choice} data-scm-remote={remote}
            onClick={() => { onPick(remote) }}>{remote}</button>
        ))}
      </div>
    </Modal>
  )
}
