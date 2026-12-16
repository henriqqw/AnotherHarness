/** The Skills section's dialogs: the install review, the installed-skill viewer, and the removal confirmation. */
import type { ReactNode } from 'react'
import type { InstalledSkillView, SkillFileView } from '@squidharness/squid-api-remotes/client'
import { Button, fileSizeText, Modal, Tag } from '@squidharness/squid-client-ui-primitives'
import type { SkillReviewState, SkillsFailure } from './skills-store.ts'
import { failureText, sourceLocation, type SkillsTranslate } from './text.ts'
import css from './SkillsSection.module.css'

/** One row of a file list; review rows also carry the script and binary flags. */
interface FileEntry {
  readonly path: string
  readonly bytes: number
  readonly sha256: string
  readonly script?: boolean
  readonly binary?: boolean
}

/** Every file with its size and SHA-256, and the selected file as source text. */
function FilePane({ files, file, t, onFile }: {
  readonly files: readonly FileEntry[]
  readonly file: SkillFileView | null
  readonly t: SkillsTranslate
  readonly onFile: (path: string) => void
}): ReactNode {
  return (
    <div className={css.filePane}>
      <h3 className={css.filesHead}>{t('filesLabel')}</h3>
      <ul className={css.fileList}>
        {files.map(entry => (
          <li key={entry.path} className={css.fileRow} data-skill-file-row={entry.path}>
            <button
              type="button"
              className={css.fileButton}
              aria-pressed={file !== null && file.path === entry.path}
              onClick={() => { onFile(entry.path) }}
            >
              <code className={css.filePath}>{entry.path}</code>
              <span className={css.fileSize}>{fileSizeText(entry.bytes)}</span>
              {entry.script === true ? <Tag>{t('script')}</Tag> : null}
              {entry.binary === true ? <Tag>{t('binary')}</Tag> : null}
            </button>
            <code className={css.fileHash}>{entry.sha256}</code>
          </li>
        ))}
      </ul>
      {file === null
        ? null
        : file.text === undefined
          ? <p className={css.meta}>{t('binaryFile')}</p>
          : <pre className={css.code} data-skill-file={file.path}>{file.text}</pre>}
    </div>
  )
}

/**
 * The review an install waits on: every file, the source commit, and SKILL.md as source text.
 * @param props - the open review and its actions.
 * @returns the review dialog.
 */
export function ReviewDialog({ review, t, onFile, onConfirm, onClose }: {
  readonly review: SkillReviewState
  readonly t: SkillsTranslate
  readonly onFile: (path: string) => void
  readonly onConfirm: () => void
  readonly onClose: () => void
}): ReactNode {
  const loaded = review.review
  const description = loaded === null
    ? t('loading')
    : loaded.commit === undefined
      ? t('reviewFrom', { source: review.sourceId })
      : t('reviewFromCommit', { source: review.sourceId, commit: loaded.commit.slice(0, 12) })
  return (
    <Modal
      open
      onClose={onClose}
      title={t('reviewTitle', { name: review.name })}
      closeLabel={t('close')}
      description={description}
      className={css.dialog as string}
      footer={(
        <>
          <Button variant="outline" onClick={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={loaded === null || review.installing} onClick={onConfirm}>
            {review.installing ? t('installing') : t('install')}
          </Button>
        </>
      )}
    >
      {review.changed ? <p className={css.warning} role="alert">{t('error.changed-since-review')}</p> : null}
      {review.error === null ? null : <p className={css.error} role="alert">{failureText(review.error, t)}</p>}
      {loaded === null ? null : <FilePane files={loaded.files} file={review.file} t={t} onFile={onFile} />}
    </Modal>
  )
}

/**
 * An installed skill's SKILL.md as source text, with every file, its size, and its hash.
 * @param props - the skill, the shown file, and the viewer's actions.
 * @returns the viewer dialog.
 */
export function ViewerDialog({ skill, file, error, t, onFile, onClose }: {
  readonly skill: InstalledSkillView
  readonly file: SkillFileView | null
  readonly error: SkillsFailure | null
  readonly t: SkillsTranslate
  readonly onFile: (path: string) => void
  readonly onClose: () => void
}): ReactNode {
  return (
    <Modal
      open
      onClose={onClose}
      title={skill.name}
      closeLabel={t('close')}
      description={sourceLocation(skill.origin)}
      className={css.dialog as string}
    >
      {error === null ? null : <p className={css.error} role="alert">{failureText(error, t)}</p>}
      <FilePane files={skill.files} file={file} t={t} onFile={onFile} />
    </Modal>
  )
}

/**
 * The confirmation a removal waits on, like the plugin manager's uninstall confirmation.
 * @param props - wording and the two outcomes.
 * @returns the confirmation dialog.
 */
export function ConfirmDialog({ title, description, confirmLabel, t, onConfirm, onCancel }: {
  readonly title: string
  readonly description: string
  readonly confirmLabel: string
  readonly t: SkillsTranslate
  readonly onConfirm: () => void
  readonly onCancel: () => void
}): ReactNode {
  return (
    <Modal
      open
      onClose={onCancel}
      title={title}
      closeLabel={t('close')}
      description={description}
      footer={(
        <>
          <Button variant="outline" onClick={onCancel}>{t('cancel')}</Button>
          <Button variant="primary" className={css.dangerButton} onClick={onConfirm}>{confirmLabel}</Button>
        </>
      )}
    />
  )
}
