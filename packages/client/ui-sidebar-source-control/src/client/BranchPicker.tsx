/**
 * The branch picker VS Code opens from the branch chip: a filter field, then
 * Create new branch…, Create new branch from…, Checkout detached…, the local
 * branches with their commit, the remote branches, and the tags. Picking a
 * remote branch creates a local branch that tracks it.
 */
import { useEffect, useMemo, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { ScmCheckoutInput, ScmRefInfo, ScmRefList } from '@squidharness/squid-api-source-control/types'
import type { TranslateNS } from '@squidharness/squid-client-ui-slots'
import { Button, Modal } from '@squidharness/squid-client-ui-primitives'
import type {} from './locales.ts'
import css from './SourceControlBody.module.css'

type T = TranslateNS<'sidebarSourceControl'>

/** Where the picker is: the list, naming a new branch (from a ref), choosing a base, or choosing a ref to detach at. */
type Step =
  | { readonly kind: 'list' }
  | { readonly kind: 'name'; readonly from?: string }
  | { readonly kind: 'from' }
  | { readonly kind: 'detached' }

/** One row of the picker. */
interface PickerItem {
  readonly id: string
  readonly label: string
  readonly detail?: string
  readonly run: () => void
}

/**
 * Whether a typed name is one Git would accept as a branch, enough to enable the Create button; Git checks the rest.
 * @param name - the typed name.
 * @returns true when it looks valid.
 */
export function plausibleBranchName(name: string): boolean {
  return name !== '' && !name.startsWith('-') && !/[\s~^:?*[\\]|\.\.|@\{|\/\/|\.lock$|\/$|\.$/.test(name)
}

/**
 * The picker.
 * @param props - the refs (undefined while loading), the checkout callback, close, and copy.
 * @param props.refs - what the Host listed; undefined while it loads.
 * @param props.onCheckout - run a checkout and close.
 * @param props.onClose - close without checking out.
 * @param props.t - namespace-bound translate.
 * @returns the modal.
 */
export function BranchPicker({ refs, onCheckout, onClose, t }: {
  readonly refs: ScmRefList | undefined
  readonly onCheckout: (input: ScmCheckoutInput) => void
  readonly onClose: () => void
  readonly t: T
}): ReactNode {
  const [step, setStep] = useState<Step>({ kind: 'list' })
  const [filter, setFilter] = useState('')
  const [active, setActive] = useState(0)
  useEffect(() => { setActive(0) }, [filter, step])
  const items = useMemo((): PickerItem[] => {
    if (refs === undefined || step.kind === 'name') return []
    const go = (next: Step): void => {
      setFilter('')
      setStep(next)
    }
    const refItems = (list: readonly ScmRefInfo[], pick: (ref: ScmRefInfo) => void): PickerItem[] => list.map(ref => ({
      id: `${ref.kind}:${ref.name}`,
      label: ref.name,
      detail: ref.kind === 'remote'
        ? t('branch.remoteDetail', { commit: ref.commit })
        : ref.kind === 'tag' ? t('branch.tagDetail', { commit: ref.commit }) : ref.commit,
      run: () => { pick(ref) },
    }))
    const all = refs.refs
    let list: PickerItem[]
    if (step.kind === 'list') {
      list = [
        { id: 'create', label: t('branch.create'), run: () => { go({ kind: 'name' }) } },
        { id: 'createFrom', label: t('branch.createFrom'), run: () => { go({ kind: 'from' }) } },
        { id: 'detached', label: t('branch.detached'), run: () => { go({ kind: 'detached' }) } },
        ...refItems(all.filter(ref => ref.kind !== 'local' || ref.current !== true), (ref) => {
          onCheckout(ref.kind === 'local' ? { kind: 'local', name: ref.name }
            : ref.kind === 'remote' ? { kind: 'remote', name: ref.name } : { kind: 'detached', ref: ref.name })
        }),
      ]
    } else if (step.kind === 'from') {
      list = refItems(all, (ref) => { go({ kind: 'name', from: ref.name }) })
    } else {
      list = refItems(all, (ref) => { onCheckout({ kind: 'detached', ref: ref.name }) })
    }
    const needle = filter.trim().toLowerCase()
    return needle === '' ? list : list.filter(item => `${item.label} ${item.detail ?? ''}`.toLowerCase().includes(needle))
  }, [refs, step, filter, t, onCheckout])
  const title = step.kind === 'name'
    ? step.from === undefined ? t('branch.nameTitle') : t('branch.nameFromTitle', { ref: step.from })
    : step.kind === 'from' ? t('branch.fromTitle') : step.kind === 'detached' ? t('branch.detachedTitle') : t('branch.title')
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (step.kind === 'name') {
      if (event.key === 'Enter' && plausibleBranchName(filter.trim())) {
        event.preventDefault()
        onCheckout({ kind: 'create', name: filter.trim(), ...step.from === undefined ? {} : { from: step.from } })
      }
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActive(index => items.length === 0 ? 0 : (index + delta + items.length) % items.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      items[active]?.run()
    }
  }
  const naming = step.kind === 'name'
  const name = filter.trim()
  return (
    <Modal open onClose={onClose} title={title} closeLabel={t('dialog.cancel')}
      footer={naming
        ? <>
          <Button onClick={onClose}>{t('dialog.cancel')}</Button>
          <Button variant="primary" disabled={!plausibleBranchName(name)} data-scm-branch-create
            onClick={() => { onCheckout({ kind: 'create', name, ...step.from === undefined ? {} : { from: step.from } }) }}>
            {t('branch.createConfirm')}
          </Button>
        </>
        : undefined}>
      <input className={css.dialogInput} value={filter} data-modal-autofocus data-scm-branch-filter
        aria-label={naming ? t('branch.namePlaceholder') : t('branch.filter')}
        placeholder={naming ? t('branch.namePlaceholder') : t('branch.filter')}
        role={naming ? undefined : 'combobox'} aria-expanded={naming ? undefined : true}
        aria-controls={naming ? undefined : 'scm-branch-list'}
        aria-activedescendant={naming || items[active] === undefined ? undefined : `scm-branch-${active}`}
        onChange={(event) => { setFilter(event.target.value) }} onKeyDown={onKeyDown} />
      {!naming && (
        <div id="scm-branch-list" role="listbox" aria-label={title} className={css.choiceList} data-scm-branch-list>
          {refs === undefined && <p className={css.note}>{t('branch.loading')}</p>}
          {items.map((item, index) => (
            <div key={item.id} id={`scm-branch-${index}`} role="option" aria-selected={index === active}
              className={index === active ? css.choiceActive : css.choice} data-scm-branch-item={item.id}
              onMouseEnter={() => { setActive(index) }} onClick={item.run}>
              <span className={css.choiceLabel}>{item.label}</span>
              {item.detail !== undefined && <span className={css.directory}>{item.detail}</span>}
            </div>
          ))}
          {refs !== undefined && items.length === 0 && <p className={css.note}>{t('branch.none')}</p>}
        </div>
      )}
    </Modal>
  )
}
