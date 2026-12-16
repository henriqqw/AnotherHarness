/**
 * The combo editor dialog: a name, an id that follows the name until the user
 * edits it, and ordered entries picked from a searchable list of every
 * non-virtual provider's models. Entries reorder by drag or by Alt+Up and
 * Alt+Down, offer only their model's efforts, and show their provider's
 * health and any routing issue. Cancel discards the draft; Save hands the
 * whole combo to the owner, which writes every combo in one form write.
 */
import { useId, useState } from 'react'
import { Button, Modal, StateDot } from '@anotherharness/ah-client-ui-primitives'
import type { ModelCatalog } from '@anotherharness/ah-api-session-controller/types'
import type { PropsLocale, PropsRuntime } from '@anotherharness/ah-client-ui-slots'
import type { FallbackRoute } from '@anotherharness/ah-llm-fallback/types'
import { chainEntryIssue, comboIdIssue, comboSlug, type ComboConfig } from './fallback-chain.ts'
import { effortOptions, movedTo, routeLabel, sameRoute, withEffort } from './route-entries.ts'
import css from './Combos.module.css'

/** Localized copy of the `llmLimits` namespace. */
export type Translate = PropsLocale<'llmLimits'>['t']

/** The Models page's health results, keyed by provider route. */
export type HealthViews = PropsRuntime<'settings.models.top'>['health']

/**
 * Render a provider's latest check as a dot named by its status line.
 * @param props.view - the provider's health, or undefined when it was not checked.
 * @returns the dot, or null.
 */
export function HealthDot({ view }: { view: ReturnType<HealthViews['get']> }) {
  if (view === undefined) return null
  return <span className={css.health} role="img" aria-label={view.label} title={view.label}>
    <StateDot state={view.state} />
  </span>
}

/**
 * Name an entry as the catalog does: its provider's display name and its model's name.
 * @param entry - one entry.
 * @param catalog - the Host's model catalog, or null before it loads.
 * @param t - localized copy.
 * @returns the entry's visible label.
 */
export function entryName(entry: FallbackRoute, catalog: ModelCatalog | null, t: Translate): string {
  const group = catalog?.groups.find(candidate => candidate.id === entry.provider)
  const model = group?.models.find(candidate => candidate.id === entry.model)
  return t('combos.candidate', { provider: group?.name ?? entry.provider, model: model?.name ?? entry.model })
}

/** What the editor starts from: an existing combo, a duplicate, or nothing. */
export interface ComboSeed {
  /** The saved id; absent for a new combo, whose id follows the name. */
  id?: string
  name: string
  entries: readonly FallbackRoute[]
}

/** Props of {@link ComboEditor}. */
export interface ComboEditorProps {
  /** Dialog title. */
  title: string
  seed: ComboSeed
  /** Ids of every other combo. */
  taken: readonly string[]
  catalog: ModelCatalog | null
  health: HealthViews
  /** Whether the form refuses writes. */
  disabled: boolean
  t: Translate
  onCancel: () => void
  /** Persist the combo; resolves whether the write was accepted. */
  onSave: (combo: ComboConfig) => Promise<boolean>
}

/**
 * Render the combo editor dialog.
 * @param props - the seed, the other ids, catalog, health, copy, and callbacks.
 * @returns the open dialog.
 */
export function ComboEditor({ title, seed, taken, catalog, health, disabled, t, onCancel, onSave }: ComboEditorProps) {
  const id = useId()
  const [name, setName] = useState(seed.name)
  const [comboId, setComboId] = useState(seed.id ?? comboSlug(seed.name))
  const [idEdited, setIdEdited] = useState(seed.id !== undefined)
  const [entries, setEntries] = useState<readonly FallbackRoute[]>(seed.entries)
  const [query, setQuery] = useState('')
  const [dragFrom, setDragFrom] = useState<number | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const idIssue = comboIdIssue(comboId, taken)
  const nameMissing = name.trim() === ''
  const locked = disabled || saving
  const needle = query.trim().toLowerCase()
  // The virtual combo route is never an entry: combos do not nest.
  const candidates = (catalog?.groups ?? []).filter(group => group.id !== 'combo').flatMap(group => group.models
    .filter(model => needle === '' || [group.name, group.id, model.name, model.id].some(text => text.toLowerCase().includes(needle)))
    .map(model => ({ provider: group.id, model: model.id, providerName: group.name, modelName: model.name })))
  const move = (from: number, to: number): void => { setEntries(current => movedTo(current, from, to)) }
  const save = async (): Promise<void> => {
    setSaving(true)
    setFailed(false)
    const accepted = await onSave({ id: comboId, name: name.trim(), entries })
    setSaving(false)
    setFailed(!accepted)
  }
  return <Modal open onClose={onCancel} title={title} closeLabel={t('combos.close')} className={css.dialog as string}
    footer={(
      <>
        <Button variant="outline" data-modal-autofocus="" onClick={onCancel}>{t('combos.cancel')}</Button>
        <Button variant="primary" disabled={locked || nameMissing || idIssue !== undefined} onClick={() => { void save() }}>
          {t('combos.save')}
        </Button>
      </>
    )}>
    <div className={css.form}>
      <label className={css.label} htmlFor={`${id}-name`}>{t('combos.name')}</label>
      <input id={`${id}-name`} className={css.input} value={name} placeholder={t('combos.namePlaceholder')} disabled={locked}
        onChange={(event) => {
          setName(event.target.value)
          if (!idEdited) setComboId(comboSlug(event.target.value))
        }} />
      {nameMissing && idEdited ? <span className={css.error}>{t('combos.nameRequired')}</span> : null}
      <label className={css.label} htmlFor={`${id}-id`}>{t('combos.id')}</label>
      <input id={`${id}-id`} className={css.input} value={comboId} disabled={locked}
        aria-invalid={idIssue !== undefined} aria-describedby={`${id}-id-note`}
        onChange={(event) => {
          setIdEdited(true)
          setComboId(event.target.value)
        }} />
      {idIssue === undefined || (comboId === '' && nameMissing)
        ? <span id={`${id}-id-note`} className={css.hint}>{t('combos.idHint')}</span>
        : <span id={`${id}-id-note`} className={css.error} role="alert">{t(idIssue === 'taken' ? 'combos.idTaken' : 'combos.idInvalid')}</span>}

      <div className={css.label}>{t('combos.entryList')}</div>
      {entries.length === 0
        ? <div className={css.hint}>{t('combos.noEditorEntries')}</div>
        : <>
          <div className={css.hint}>{t('combos.reorderHint')}</div>
          <ol className={css.entries} aria-label={t('combos.entryList')}>
            {entries.map((entry, index) => {
              const label = routeLabel(entry)
              const issue = catalog === null ? undefined : chainEntryIssue(entry, catalog)
              const efforts = effortOptions(entry, catalog)
              return <li key={label} className={css.entry} tabIndex={0} draggable={!locked} data-issue={issue}
                aria-label={entryName(entry, catalog, t)}
                onDragStart={() => { setDragFrom(index) }}
                onDragOver={(event) => { event.preventDefault() }}
                onDragEnd={() => { setDragFrom(undefined) }}
                onDrop={(event) => {
                  event.preventDefault()
                  if (dragFrom !== undefined && dragFrom !== index) move(dragFrom, index)
                  setDragFrom(undefined)
                }}
                onKeyDown={(event) => {
                  if (!event.altKey || locked || event.target !== event.currentTarget) return
                  const to = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : -1
                  if (to < 0 || to >= entries.length) return
                  event.preventDefault()
                  move(index, to)
                }}>
                <HealthDot view={health.get(entry.provider)} />
                <span className={css.route}>{entryName(entry, catalog, t)}</span>
                {efforts.length > 0 ? (
                  <select className={css.select} aria-label={t('fallback.effortLabel', { route: label })} disabled={locked}
                    value={entry.reasoningEffort ?? ''}
                    onChange={(event) => {
                      const effort = event.target.value
                      setEntries(current => current.map((candidate, at) => at === index ? withEffort(candidate, effort) : candidate))
                    }}>
                    <option value="">{t('fallback.effortDefault')}</option>
                    {efforts.map(effort => <option key={effort} value={effort}>{effort}</option>)}
                  </select>
                ) : null}
                <Button size="sm" disabled={locked || index === 0} aria-label={t('fallback.moveUp', { route: label })}
                  onClick={() => { move(index, index - 1) }}>{t('fallback.up')}</Button>
                <Button size="sm" disabled={locked || index === entries.length - 1} aria-label={t('fallback.moveDown', { route: label })}
                  onClick={() => { move(index, index + 1) }}>{t('fallback.down')}</Button>
                <Button size="sm" disabled={locked} aria-label={t('fallback.removeEntry', { route: label })}
                  onClick={() => { setEntries(current => current.filter((_entry, at) => at !== index)) }}>{t('fallback.remove')}</Button>
                {issue === undefined ? null : <span className={css.issue} role="note">{t(`fallback.issue.${issue}` as const)}</span>}
              </li>
            })}
          </ol>
        </>}

      <label className={css.label} htmlFor={`${id}-search`}>{t('combos.search')}</label>
      <input id={`${id}-search`} className={css.input} type="search" value={query} placeholder={t('combos.search')}
        onChange={(event) => { setQuery(event.target.value) }} />
      {candidates.length === 0
        ? <div className={css.hint}>{t('combos.noMatches')}</div>
        : <ul className={css.candidates} aria-label={t('combos.search')}>
          {candidates.map(candidate => (
            <li key={routeLabel(candidate)}>
              <button type="button" className={css.candidate}
                disabled={locked || entries.some(entry => sameRoute(entry, candidate))}
                aria-label={t('combos.addEntry', { model: candidate.modelName, provider: candidate.providerName })}
                onClick={() => { setEntries(current => [...current, { provider: candidate.provider, model: candidate.model }]) }}>
                {t('combos.candidate', { provider: candidate.providerName, model: candidate.modelName })}
              </button>
            </li>
          ))}
        </ul>}
      {failed ? <div className={css.error} role="alert">{t('combos.saveFailed')}</div> : null}
    </div>
  </Modal>
}
