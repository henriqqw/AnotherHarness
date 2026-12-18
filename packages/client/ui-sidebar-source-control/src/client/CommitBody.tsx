/**
 * The tab a Graph commit opens (specs/workspace/0007 AC-2): the paths the
 * commit changed against its first parent, each opening a comparison of the
 * first parent with the commit.
 */
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { ScmCommitFile } from '@squidharness/squid-api-source-control/types'
import type { PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import { parseScmCommitAddress, scmDiffAddress, shortCommit } from './diff-address.ts'
import { SCM_LETTERS, splitPath } from './model.ts'
import type { SourceControlInjected } from './remote.ts'
import type {} from './locales.ts'
import css from './DiffBody.module.css'

/** The commit tab's composed props. */
export type CommitBodyProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & SourceControlInjected
  & PropsLocale<'sidebarSourceControl'>

/** One Graph commit's files. */
export function CommitBody({ useTabInfo, commitChanges, t }: CommitBodyProps): ReactNode {
  const { tab } = useTabInfo()
  const coordinates = parseScmCommitAddress(tab.navigation.address)
  const [files, setFiles] = useState<readonly ScmCommitFile[] | 'loading' | 'failed'>('loading')
  const sessionId = coordinates?.sessionId
  const commit = coordinates?.commit
  const load = useCallback(() => {
    if (sessionId === undefined || commit === undefined) return
    void commitChanges(sessionId, commit).then((next) => { if (!tab.signal.aborted) setFiles(next ?? 'failed') })
  }, [commitChanges, sessionId, commit, tab.signal])
  useEffect(() => { load() }, [load])
  useEffect(() => tab.actions.bindCommands({ refresh: load }), [tab.actions, load])
  if (sessionId === undefined || commit === undefined) {
    return <p className={css.line} data-scm-commit-state="invalid">{t('diff.invalid')}</p>
  }
  return (
    <div className={css.root} data-scm-commit-tab={commit}>
      <div className={css.header}>
        <span className={css.title}>{t('commitTab.title', { commit: shortCommit(commit) })}</span>
        <span className={css.side}>{typeof files === 'object' ? t('commitTab.count', { count: String(files.length) }) : ''}</span>
      </div>
      {files === 'loading' && <p className={css.line}>{t('loading')}</p>}
      {files === 'failed' && <p className={css.line} data-scm-commit-state="failed">{t('commitTab.failed')}</p>}
      {typeof files === 'object' && (
        <ul className={css.fileList} aria-label={t('commitTab.title', { commit: shortCommit(commit) })}>
          {files.map((file) => {
            const { name, directory } = splitPath(file.path)
            return (
              <li key={file.path}>
                <button type="button" className={css.fileRow} data-scm-commit-file={file.path}
                  aria-label={t('commitTab.fileLabel', { file: file.path, status: t(`status.${file.status}`) })}
                  onClick={() => {
                    tab.actions.openResource(scmDiffAddress({
                      sessionId, side: 'commit', commit, path: file.path, ...file.origPath === undefined ? {} : { origPath: file.origPath },
                    }))
                  }}>
                  <span className={css.fileName}>{name}</span>
                  <span className={css.fileDirectory}>{file.origPath === undefined ? directory : `${file.origPath} →`}</span>
                  <span className={css.fileLetter} title={t(`status.${file.status}`)}>{SCM_LETTERS[file.status]}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
