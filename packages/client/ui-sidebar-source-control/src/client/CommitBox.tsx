/**
 * The commit box and the primary button under it, as VS Code draws them. The
 * box keeps a draft per repository across tab switches and reloads, names the
 * branch in its placeholder, and commits on Ctrl/Cmd+Enter (scoped to the
 * box, so the composer's Ctrl+Enter keeps its own meaning). The button commits,
 * publishes the branch, or syncs it, and its menu offers Commit, Commit
 * (Amend), Commit & Push and Commit & Sync. A sparkle button in the box drafts
 * a message from the staged changes with the Session's model, naming the model
 * in its tooltip, and turns into Stop while the message streams in.
 */
import { useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { TranslateNS } from '@squidharness/squid-client-ui-slots'
import { IconChevronDownOutlineRegular, IconSparkleRegular, IconStopFillRegular, Menu } from '@squidharness/squid-client-ui-primitives'
import type { MessageGeneration } from './generate.ts'
import type { ScmPrimaryAction } from './model.ts'
import { useShared, type SharedValue } from './view-state.ts'
import type {} from './locales.ts'
import css from './SourceControlBody.module.css'

type T = TranslateNS<'sidebarSourceControl'>

/** The commit variants the button's menu offers. */
export type ScmCommitKind = 'commit' | 'amend' | 'commitPush' | 'commitSync'

/** Props of the commit box. */
export interface CommitBoxProps {
  readonly draft: SharedValue<string>
  /** The branch a commit lands on; undefined on a detached head. */
  readonly branch: string | undefined
  readonly primary: ScmPrimaryAction
  /** Why committing is impossible right now (untrusted, an operation running); undefined when it is possible. */
  readonly blocked: string | undefined
  readonly onCommit: (kind: ScmCommitKind) => void
  /** Publish or sync, when the primary action is one of them. */
  readonly onPrimary: () => void
  /** How many paths are staged; a message is generated from them. */
  readonly staged: number
  readonly generation: MessageGeneration
  readonly t: T
}

/**
 * The commit box and primary button.
 * @param props - the draft, the branch, the primary action, callbacks and copy.
 * @returns the commit section.
 */
export function CommitBox({ draft, branch, primary, blocked, onCommit, onPrimary, staged, generation, t }: CommitBoxProps): ReactNode {
  const message = useShared(draft)
  const [menuOpen, setMenuOpen] = useState(false)
  // Nothing commits while a message is still streaming in.
  const disabled = blocked !== undefined || generation.running
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
    // The box owns Ctrl/Cmd+Enter while it has focus.
    event.preventDefault()
    event.stopPropagation()
    if (!disabled) onCommit('commit')
  }
  const label = primary.kind === 'publish' ? t('primary.publish')
    : primary.kind === 'sync' ? t('primary.sync', { behind: String(primary.behind), ahead: String(primary.ahead) })
      : t('primary.commit')
  const primaryEnabled = !disabled && (primary.kind !== 'commit' || primary.enabled)
  return (
    <div className={css.commit} data-scm-commit>
      <div className={css.commitField}>
        <textarea className={css.commitInput} value={message} rows={1} disabled={blocked !== undefined} readOnly={generation.running}
          data-scm-commit-message aria-label={t('commit.label')} aria-busy={generation.running}
          placeholder={branch === undefined ? t('commit.placeholderDetached') : t('commit.placeholder', { branch })}
          title={blocked}
          onChange={(event) => { draft.set(event.target.value) }} onKeyDown={onKeyDown} />
        <GenerateButton generation={generation} staged={staged} blocked={blocked} t={t} />
      </div>
      {generation.truncated && <p className={css.commitNote} data-scm-message-truncated>{t('message.truncated')}</p>}
      {generation.failure !== undefined && (
        <p className={css.commitWarning} role="alert" data-scm-message-failed>{t('message.failed', { reason: generation.failure })}</p>
      )}
      {branch === undefined && <p className={css.commitWarning} data-scm-detached-warning>{t('commit.detached')}</p>}
      <div className={css.primaryRow}>
        <button type="button" className={css.primaryButton} disabled={!primaryEnabled} title={blocked} data-scm-primary={primary.kind}
          onClick={() => { if (primary.kind === 'commit') onCommit('commit'); else onPrimary() }}>
          {label}
        </button>
        <Menu open={menuOpen} align="end" autoFocus onClose={() => { setMenuOpen(false) }}
          items={[
            { id: 'commit', label: t('commit.commit') },
            { id: 'amend', label: t('commit.amend') },
            { id: 'commitPush', label: t('commit.commitPush') },
            { id: 'commitSync', label: t('commit.commitSync') },
          ]}
          onSelect={(id) => {
            setMenuOpen(false)
            if (id === 'commit' || id === 'amend' || id === 'commitPush' || id === 'commitSync') onCommit(id)
          }}
          anchor={
            <button type="button" className={css.primaryMenu} disabled={disabled} aria-label={t('commit.more')} aria-haspopup="menu"
              aria-expanded={menuOpen} data-scm-commit-menu onClick={() => { setMenuOpen(open => !open) }}>
              <IconChevronDownOutlineRegular />
            </button>
          } />
      </div>
    </div>
  )
}

/**
 * Generate Commit Message, or Stop while a message streams in.
 * @param props - the generation, the staged count, why the box is blocked, and copy.
 * @param props.generation - the generation's state and actions.
 * @param props.staged - how many paths are staged.
 * @param props.blocked - why the box is blocked; undefined when it is not.
 * @param props.t - namespace-bound translate.
 * @returns the button.
 */
function GenerateButton({ generation, staged, blocked, t }: {
  readonly generation: MessageGeneration
  readonly staged: number
  readonly blocked: string | undefined
  readonly t: T
}): ReactNode {
  if (generation.running) {
    return (
      <button type="button" className={css.commitGenerate} aria-label={t('message.stop')} title={t('message.stop')}
        data-scm-generate="stop" onClick={generation.stop}>
        <IconStopFillRegular />
      </button>
    )
  }
  const { model } = generation
  const reason = blocked ?? (staged === 0 ? t('message.nothingStaged')
    : model?.kind === 'ready' ? undefined : t('message.noModel'))
  const title = reason ?? (model?.kind === 'ready' ? t('message.generateWith', { model: `${model.provider}/${model.model}` }) : undefined)
  return (
    <button type="button" className={css.commitGenerate} aria-label={t('message.generate')} title={title}
      disabled={reason !== undefined} data-scm-generate="generate" onClick={generation.generate}>
      <IconSparkleRegular />
    </button>
  )
}
