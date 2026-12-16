/**
 * The Combos section at the top of the Models page. Each combo is a card
 * with its entries as chips, each beside its provider's health dot, plus
 * Edit and a ⋯ menu with Duplicate and Delete. Delete asks first, hides the
 * card behind an undo toast, and writes when the toast ends or the page
 * unmounts. Every write sends the whole `combos` list through the
 * `llm-fallback` form.
 */
import { useRef, useState } from 'react'
import {
  Button, EmptyState, OverflowMenu, SettingsCard, SettingsSection, UndoToast, useDeferredRemoval,
} from '@anotherharness/ah-client-ui-primitives'
import type { ModelCatalog } from '@anotherharness/ah-api-session-controller/types'
import type { ObservableSnapshot } from '@anotherharness/ah-client-store'
import type { ConfigFormSnapshot } from '@anotherharness/ah-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@anotherharness/ah-client-ui-slots'
import { ComboEditor, entryName, HealthDot, type ComboSeed } from './ComboEditor.tsx'
import type { ComboConfig, FallbackConfig } from './fallback-chain.ts'
import type { FieldMutation } from './field-preference.ts'
import { routeLabel } from './route-entries.ts'
import css from './Combos.module.css'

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

const NO_COMBOS: readonly ComboConfig[] = []

/** The open editor: the combo it replaces, where it started, and its title. */
interface Editing {
  original?: string
  seed: ComboSeed
  title: string
}

/**
 * Render the Combos section.
 * @param props - settings hooks, the writer, the page's health results, and localized copy.
 * @returns the section above the providers.
 */
export function CombosSection({ useFallback, useCatalog, useMutation, setCombos, health, t }: PropsRuntime<'settings.models.top'> & Face) {
  const fallback = useFallback(value => value)
  const catalog = useCatalog(value => value)
  const mutation = useMutation(value => value)
  const combos = fallback.value?.combos ?? NO_COMBOS
  // A deferred delete writes after the toast, so it reads the list current then.
  const latest = useRef(combos)
  latest.current = combos
  const removal = useDeferredRemoval()
  const [editing, setEditing] = useState<Editing | undefined>(undefined)
  const disabled = fallback.status !== 'ready' || !fallback.writable || mutation.busy
  const shown = combos.filter(combo => combo.id !== removal.pending)
  const pendingName = combos.find(combo => combo.id === removal.pending)?.name ?? ''

  const save = async (original: string | undefined, combo: ComboConfig): Promise<boolean> => {
    const current = latest.current
    const at = current.findIndex(candidate => candidate.id === original)
    const accepted = await setCombos(at < 0 ? [...current, combo] : current.map((candidate, index) => index === at ? combo : candidate))
    if (accepted) setEditing(undefined)
    return accepted
  }

  return <SettingsSection title={t('combos.title')} description={t('combos.description')}
    action={(
      <Button size="sm" variant="outline" disabled={disabled}
        onClick={() => { setEditing({ seed: { name: '', entries: [] }, title: t('combos.editorNew') }) }}>
        {t('combos.new')}
      </Button>
    )}>
    {shown.length === 0
      ? <EmptyState title={t('combos.empty')} description={t('combos.emptyHint')} />
      : shown.map(combo => (
        <SettingsCard key={combo.id} anchor={`combo:${combo.id}`} title={combo.name}
          actions={(
            <>
              <Button size="sm" disabled={disabled} aria-label={t('combos.editLabel', { name: combo.name })}
                onClick={() => { setEditing({ original: combo.id, seed: combo, title: t('combos.editorEdit') }) }}>
                {t('combos.edit')}
              </Button>
              <OverflowMenu label={t('combos.more', { name: combo.name })} disabled={disabled}
                items={[
                  { id: 'duplicate', label: t('combos.duplicate') },
                  {
                    id: 'delete',
                    label: t('combos.delete'),
                    danger: true,
                    confirm: {
                      title: t('combos.deleteTitle', { name: combo.name }),
                      description: t('combos.deleteDescription'),
                      confirmLabel: t('combos.delete'),
                      cancelLabel: t('combos.cancel'),
                      closeLabel: t('combos.close'),
                    },
                  },
                ]}
                onSelect={(action) => {
                  if (action === 'duplicate') {
                    setEditing({ seed: { name: t('combos.copyName', { name: combo.name }), entries: combo.entries }, title: t('combos.editorNew') })
                    return
                  }
                  removal.remove(combo.id, () => {
                    void setCombos(latest.current.filter(candidate => candidate.id !== combo.id))
                  })
                }} />
            </>
          )}>
          {combo.entries.length === 0
            ? <div className={css.hint}>{t('combos.noEntries')}</div>
            : <ul className={css.chips} aria-label={t('combos.entriesLabel', { name: combo.name })}>
              {combo.entries.map(entry => (
                <li key={routeLabel(entry)} className={css.chip}>
                  <HealthDot view={health.get(entry.provider)} />
                  {entryName(entry, catalog, t)}
                </li>
              ))}
            </ul>}
        </SettingsCard>
      ))}
    {mutation.failed && editing === undefined ? <div className={css.error} role="alert">{t('combos.saveFailed')}</div> : null}
    {editing === undefined
      ? null
      : <ComboEditor title={editing.title} seed={editing.seed} catalog={catalog} health={health} disabled={disabled} t={t}
        taken={combos.filter(combo => combo.id !== editing.original).map(combo => combo.id)}
        onCancel={() => { setEditing(undefined) }}
        onSave={combo => save(editing.original, combo)} />}
    <UndoToast removal={removal} text={t('combos.deleted', { name: pendingName })} undoLabel={t('combos.undo')} />
  </SettingsSection>
}
