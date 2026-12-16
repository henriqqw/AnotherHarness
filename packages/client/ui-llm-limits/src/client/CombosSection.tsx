/**
 * The Combos section at the top of the Models page: one card per named combo
 * of `llm-fallback`, each with its models as chips carrying the provider's
 * health dot, Edit, and a ⋯ menu with Duplicate and Delete. The editor takes a
 * name, an id derived from it until the user types one, and an ordered,
 * searchable list of the models of every configured provider. Every save
 * writes the whole combo list through the `llm-fallback` form; Delete hides the
 * card behind an undo toast and writes when the toast ends.
 */
import { useEffect, useId, useRef, useState } from 'react'
import {
  Button, EmptyState, Input, OverflowMenu, SettingsCard, SettingsSection, UndoToast, useDeferredRemoval,
} from '@squidharness/squid-client-ui-primitives'
import type { ModelCatalog } from '@squidharness/squid-api-session-controller/types'
import type { ObservableSnapshot } from '@squidharness/squid-client-store'
import type { ConfigFormSnapshot } from '@squidharness/squid-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { ProviderHealthDot } from '@squidharness/squid-client-ui-settings-models/client'
import type { FallbackRoute } from '@squidharness/squid-llm-fallback/types'
import type { ComboConfig, FallbackConfig } from './fallback-chain.ts'
import type { FieldMutation } from './field-preference.ts'
import { healthTone, RouteList } from './RouteList.tsx'
import css from './LimitsCards.module.css'

/** Accepted combos, the model catalog, mutation state, and the writer supplied by the plugin. */
export interface CombosSectionInjected {
  hooks: {
    fallback: ObservableSnapshot<ConfigFormSnapshot<FallbackConfig>>
    catalog: ObservableSnapshot<ModelCatalog | null>
    mutation: ObservableSnapshot<FieldMutation>
  }
  setCombos(combos: readonly ComboConfig[]): Promise<boolean>
}

type Face = InjectFace<CombosSectionInjected> & PropsLocale<'llmLimits'>
type Translate = Face['t']

/** The combo id rule of `llm-fallback`. */
export const COMBO_ID = /^[a-z0-9][a-z0-9-]{0,63}$/

const NO_COMBOS: readonly ComboConfig[] = []

/**
 * Derive a combo id from its name: lowercase ASCII letters and digits joined by
 * single hyphens, at most 64 characters.
 * @param name - the combo's display name.
 * @returns the id, empty when the name has no letter or digit.
 */
export function comboIdFrom(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 64)
    .replace(/-+$/, '')
}

/** What the editor opens on: a new combo (optionally seeded by Duplicate) or an existing one. */
type Editing =
  | { readonly mode: 'new'; readonly seed?: ComboConfig }
  | { readonly mode: 'edit'; readonly id: string }

/** Props of {@link ComboEditor}. */
interface ComboEditorProps {
  initial: ComboConfig | undefined
  /** The id the edited combo already holds, which stays its own. */
  ownId: string | undefined
  taken: readonly string[]
  catalog: ModelCatalog | null
  health: Readonly<Record<string, ProviderHealthDot>> | undefined
  disabled: boolean
  failed: boolean
  onSave: (combo: ComboConfig) => void
  onCancel: () => void
  onUnsavedChange: ((unsaved: boolean) => void) | undefined
  t: Translate
}

/**
 * The combo editor: name, id, and models.
 * @param props - the combo to start from, ids already taken, and the handlers.
 * @returns the editor.
 */
export function ComboEditor(props: ComboEditorProps) {
  const id = useId()
  const { t, initial } = props
  const [name, setName] = useState(initial?.name ?? '')
  const [typedId, setTypedId] = useState<string | undefined>(props.ownId)
  const [entries, setEntries] = useState<FallbackRoute[]>(() => [...initial?.entries ?? []])
  const comboId = typedId ?? comboIdFrom(name)
  const invalid = comboId !== '' && !COMBO_ID.test(comboId)
  const taken = comboId !== props.ownId && props.taken.includes(comboId)
  const draft: ComboConfig = { id: comboId, name: name.trim(), entries }
  const dirty = props.ownId === undefined
    ? name !== '' || entries.length > 0
    : JSON.stringify(draft) !== JSON.stringify(initial)
  const ready = draft.name !== '' && comboId !== '' && !invalid && !taken && dirty
  const { onUnsavedChange } = props
  useEffect(() => {
    onUnsavedChange?.(dirty)
  }, [dirty, onUnsavedChange])
  useEffect(() => () => { onUnsavedChange?.(false) }, [onUnsavedChange])
  return (
    <form
      className={css['editor']}
      onSubmit={(event) => {
        event.preventDefault()
        if (ready && !props.disabled) props.onSave(draft)
      }}
    >
      <label className={css['field']} htmlFor={`${id}-name`}>
        {t('combos.name')}
        <Input
          id={`${id}-name`}
          value={name}
          placeholder={t('combos.namePlaceholder')}
          disabled={props.disabled}
          onChange={(event) => { setName(event.target.value) }}
        />
      </label>
      <label className={css['field']} htmlFor={`${id}-id`}>
        {t('combos.id')}
        <Input
          id={`${id}-id`}
          value={comboId}
          disabled={props.disabled}
          aria-invalid={invalid || taken}
          aria-describedby={`${id}-id-hint`}
          onChange={(event) => { setTypedId(event.target.value) }}
        />
      </label>
      <div id={`${id}-id-hint`} className={invalid || taken ? css['error'] : css['hint']} role={invalid || taken ? 'alert' : undefined}>
        {invalid ? t('combos.idInvalid') : taken ? t('combos.idTaken') : t('combos.idHint', { id: comboId === '' ? '…' : comboId })}
      </div>
      <RouteList
        entries={entries}
        onChange={setEntries}
        catalog={props.catalog}
        health={props.health}
        disabled={props.disabled}
        label={t('combos.models')}
        empty={t('combos.emptyModels')}
        t={t}
      />
      {props.failed ? <div className={css['error']} role="alert">{t('combos.saveFailed')}</div> : null}
      <div className={css['actions']}>
        <Button size="sm" disabled={props.disabled} onClick={props.onCancel}>{t('combos.cancel')}</Button>
        <Button size="sm" variant="primary" type="submit" disabled={props.disabled || !ready}>
          {props.disabled ? t('combos.saving') : t('combos.save')}
        </Button>
      </div>
    </form>
  )
}

function ComboChips({ combo, catalog, health }: {
  combo: ComboConfig
  catalog: ModelCatalog | null
  health: Readonly<Record<string, ProviderHealthDot>> | undefined
}) {
  return (
    <ul className={css['chips']}>
      {combo.entries.map((entry) => {
        const group = catalog?.groups.find(candidate => candidate.id === entry.provider)
        const model = group?.models.find(candidate => candidate.id === entry.model)
        const dot = health?.[entry.provider]
        return (
          <li key={`${entry.provider}\u0000${entry.model}`} className={css['chip']}>
            {dot === undefined ? null : <span className={css['dot']} data-tone={healthTone(dot)} aria-hidden="true" />}
            {group === undefined || model === undefined ? `${entry.provider}/${entry.model}` : `${group.name} · ${model.name}`}
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Render the Combos section.
 * @param props - settings hooks, the writer, the page's health facts, and localized copy.
 * @returns the section above the provider cards.
 */
export function CombosSection(props: PropsRuntime<'settings.models.top'> & Face) {
  const { useFallback, useCatalog, useMutation, setCombos, t, health, saved, setUnsaved } = props
  const fallback = useFallback(value => value)
  const catalog = useCatalog(value => value)
  const mutation = useMutation(value => value)
  const combos = fallback.value?.combos ?? NO_COMBOS
  const latest = useRef(combos)
  latest.current = combos
  const [editing, setEditing] = useState<Editing | undefined>(undefined)
  const [removed, setRemoved] = useState<ComboConfig | undefined>(undefined)
  const deferred = useDeferredRemoval()
  const disabled = fallback.status !== 'ready' || !fallback.writable || mutation.busy
  const visible = combos.filter(combo => combo.id !== deferred.pending)

  const save = (draft: ComboConfig, replacing: string | undefined): void => {
    const current = latest.current
    const next = replacing === undefined
      ? [...current, draft]
      : current.map(combo => combo.id === replacing ? draft : combo)
    void setCombos(next).then((accepted) => {
      if (!accepted) return
      setEditing(undefined)
      saved?.()
    })
  }

  const editor = (initial: ComboConfig | undefined, ownId: string | undefined) => (
    <ComboEditor
      key={ownId ?? 'new'}
      initial={initial}
      ownId={ownId}
      taken={combos.map(combo => combo.id)}
      catalog={catalog}
      health={health}
      disabled={disabled}
      failed={mutation.failed}
      onSave={(draft) => { save(draft, ownId) }}
      onCancel={() => { setEditing(undefined) }}
      onUnsavedChange={setUnsaved}
      t={t}
    />
  )

  return (
    <SettingsSection
      title={t('combos.title')}
      description={t('combos.description')}
      action={(
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || editing !== undefined}
          onClick={() => { setEditing({ mode: 'new' }) }}
        >
          {t('combos.new')}
        </Button>
      )}
    >
      {editing?.mode === 'new'
        ? <SettingsCard anchor="combo:new" title={t('combos.newTitle')}>{editor(editing.seed, undefined)}</SettingsCard>
        : null}
      {visible.length === 0 && editing?.mode !== 'new'
        ? <EmptyState title={t('combos.empty')} description={t('combos.emptyDescription')} />
        : null}
      {visible.map((combo) => {
        const open = editing?.mode === 'edit' && editing.id === combo.id
        return (
          <SettingsCard
            key={combo.id}
            anchor={`combo:${combo.id}`}
            title={combo.name}
            description={t('combos.route', { id: combo.id })}
            actions={(
              <>
                <Button
                  size="sm"
                  aria-label={t('combos.editLabel', { name: combo.name })}
                  aria-expanded={open}
                  disabled={disabled || (editing !== undefined && !open)}
                  onClick={() => { setEditing(open ? undefined : { mode: 'edit', id: combo.id }) }}
                >
                  {t('combos.edit')}
                </Button>
                <OverflowMenu
                  label={t('combos.more', { name: combo.name })}
                  disabled={disabled}
                  items={[
                    { id: 'duplicate', label: t('combos.duplicate'), disabled: editing !== undefined },
                    {
                      id: 'delete',
                      label: t('combos.delete'),
                      danger: true,
                      confirm: {
                        title: t('combos.deleteTitle', { name: combo.name }),
                        description: t('combos.deleteDescription', { id: combo.id }),
                        confirmLabel: t('combos.delete'),
                        cancelLabel: t('combos.cancel'),
                        closeLabel: t('combos.close'),
                      },
                    },
                  ]}
                  onSelect={(action) => {
                    if (action === 'duplicate') {
                      const name = t('combos.copyName', { name: combo.name })
                      setEditing({ mode: 'new', seed: { id: comboIdFrom(name), name, entries: combo.entries } })
                      return
                    }
                    if (open) setEditing(undefined)
                    setRemoved(combo)
                    deferred.remove(combo.id, () => {
                      void setCombos(latest.current.filter(candidate => candidate.id !== combo.id))
                    })
                  }}
                />
              </>
            )}
          >
            {open ? editor(combo, combo.id) : <ComboChips combo={combo} catalog={catalog} health={health} />}
          </SettingsCard>
        )
      })}
      {removed === undefined
        ? null
        : <UndoToast removal={deferred} text={t('combos.deleted', { name: removed.name })} undoLabel={t('combos.undo')} />}
    </SettingsSection>
  )
}
