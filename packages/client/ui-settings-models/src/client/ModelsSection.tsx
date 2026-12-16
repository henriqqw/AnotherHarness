/**
 * Models settings section. The page reads, in order: the `settings.models.top`
 * area (the Combos section), the provider cards joined from the configurable
 * directory, settings namespaces, and credential states, and the
 * `settings.models.footer` area (the "Fallback for other models" card). The
 * page header offers Add provider and Check all.
 *
 * Each card shows one status dot: the latest health check once the user ran
 * Test or Check all, and the confirmed API-key state before that. A
 * whole-section provider without a configured key renders as its open setup
 * card instead, but only in the first-run posture — no provider on the page
 * can serve requests yet — and only until the user closes that card.
 *
 * Add provider is a two-step dialog ({@link AddProviderDialog}). Remove sits
 * in the card's ⋯ menu: after its confirm step the card hides at once and the
 * write waits for the undo toast to end, or for the page to unmount, so Undo
 * writes nothing back. Every other mutation writes through the wire, and the
 * page re-renders from pushed invalidations or the post-apply reload.
 */

import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  Button, EmptyState, SettingsPage, SettingsSection, UndoToast, useDeferredRemoval,
} from '@anotherharness/ah-client-ui-primitives'
import type { InjectFace, PropsRenderSlots } from '@anotherharness/ah-client-ui-slots'
// Type-only: pulls this package's SlotMap merge (the Models child slots).
import type {} from './slot-contract.ts'
import type { ProviderHealthView } from './slot-contract.ts'
import { AddProviderDialog, addableRows } from './AddProviderDialog.tsx'
import type { AddStep } from './AddProviderDialog.tsx'
import { healthView } from './health.ts'
import type { ProviderHealthStore } from './health.ts'
import { ProviderCard } from './ProviderCard.tsx'
import { SiteIconControls } from './SiteIconControls.tsx'
import { protocolChoices, providerUsable } from './store.ts'
import type { ModelsSettingsStore, ProviderRow } from './store.ts'
import { keyConfiguredOf, providerCopy, targetOf } from './provider-targets.ts'
import type { EditorTarget, ProviderIdentity } from './provider-targets.ts'
import type { ModelsOperations } from './operations.ts'
import type { SettingsSchemaOperations } from './schema-operations.ts'
import { ProviderEditor } from './ProviderEditor.tsx'
import type { ProviderEditorProps } from './ProviderEditor.tsx'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

export { providerCopy, providerTargetLabel } from './provider-targets.ts'
export type { ProviderIdentity } from './provider-targets.ts'

/** Injected dependencies of {@link ModelsSection} (slot `inject`). */
export interface ModelsSectionInjected {
  /** The page store (loaded on mount, refreshed on pushed invalidations). */
  controller: ModelsSettingsStore
  hooks: {
    /** Page snapshot bound by the UI renderer as useSnapshot. */
    snapshot: ModelsSettingsStore['store']
    /** Provider health bound by the UI renderer as useHealth. */
    health: ProviderHealthStore['store']
  }
  /** The in-memory provider health; checks run only on Test and Check all. */
  health: ProviderHealthStore
  /** The Host operations the section and its cards invoke. */
  operations: ModelsOperations
  /** Settings schema and immutable path callbacks. */
  schema: SettingsSchemaOperations
  /** Section copy. */
  t: (key: keyof typeof en) => string
}

/** The child slots this section declares and dispatches (see ./slot-contract.ts). */
type ModelsChildSlots = 'settings.models.provider-card' | 'settings.models.top' | 'settings.models.footer'

/** The child-slot dispatch function the renderer binds for the section. */
type ModelsRenderSlot = PropsRenderSlots<ModelsChildSlots>['renderSlot']

/**
 * Props delivered by the slot outlet: the inject face spread flat (the
 * renderer erases the share boundary at the render call) plus the child-slot
 * dispatch seat. The seat is required: the renderer binds it at the render
 * call itself — unlike the inject face it is never absent at runtime — and a
 * direct render that forgets it fails to compile instead of mounting nothing.
 */
export type ModelsSectionProps = Partial<InjectFace<ModelsSectionInjected>> & PropsRenderSlots<ModelsChildSlots>

type ModelsSectionFace = InjectFace<ModelsSectionInjected>

/** Values that vary around the shared provider-editor rendering. */
interface ProviderEditorRenderProps extends Pick<
  ProviderEditorProps,
  'namespace' | 'schema' | 'operations' | 't' | 'readOnly' | 'onClose'
> {
  target: EditorTarget
}

/** Render an editor for either the setup posture or an expanded provider row. */
function renderProviderEditor({ target, ...props }: ProviderEditorRenderProps): ReactNode {
  return (
    <ProviderEditor
      provider={target.provider}
      displayName={target.displayName}
      settingsPath={target.settingsPath}
      {...target.declared === true ? { declared: true } : {}}
      {...props}
    />
  )
}

/**
 * Remove one user-added provider and its page-managed credential. Credential
 * removal comes first so a second-step failure leaves the provider row visible
 * and the whole operation safely retryable; both unsets are idempotent.
 * The settings removal names the profile rather than rebuilding its whole
 * namespace from a partial view.
 * @param operations - the page's Host operations.
 * @param controller - the page store to refresh.
 * @param target - the provider's settings address and optional managed credential.
 * @returns the failure message, or undefined once the write and reload landed.
 */
export async function removeProviderProfile(
  operations: ModelsOperations,
  controller: ModelsSettingsStore,
  target: { settingsNs: string; settingsPath: readonly string[]; credentialRef?: string },
): Promise<string | undefined> {
  if (target.credentialRef !== undefined) {
    const credential = await operations.removeCredential(target.credentialRef)
    if (credential !== undefined) return credential
  }
  const written = await operations.writeSettings(
    target.settingsNs,
    [{ op: 'unset', path: [...target.settingsPath] }],
    undefined,
  )
  if (written.kind !== 'written') return written.message
  await controller.load()
  return undefined
}

/**
 * Whether a whole-section provider still needs its first key: an unconfigured
 * credential opens the setup card instead of showing a row. This is the
 * first-run posture alone — a user who can already reach some provider gets an
 * ordinary row with the missing-key dot, since nothing here is blocking them.
 * @param row - the joined provider row.
 * @param anyUsable - whether any joined row can already serve requests.
 * @returns whether to render the setup card.
 */
export function needsSetup(row: ProviderRow, anyUsable: boolean): boolean {
  if (anyUsable || row.entry.provider === 'deepseek-account') return false
  if (row.entry.settingsPath.length > 0) return false
  return row.credential?.configured !== true
}


/**
 * Format a Host instant as a local time of day for the health text.
 * @param locale - the dictionary's BCP 47 locale.
 * @returns the formatter.
 */
function timeFormatter(locale: string): (at: number) => string {
  const format = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' })
  return at => format.format(at)
}

/**
 * Render the Models section content column.
 * @param props - slot-delivered injected dependencies.
 * @returns the section, or null while the shell has not injected yet.
 */
export function ModelsSection(props: ModelsSectionProps): ReactNode {
  const { controller, useSnapshot, useHealth, health, operations, schema, t, renderSlot } = props
  if (
    controller === undefined || useSnapshot === undefined || useHealth === undefined || health === undefined
    || operations === undefined || schema === undefined || t === undefined
  ) return null
  return <Loaded injected={{ controller, useSnapshot, useHealth, health, operations, schema, t }} renderSlot={renderSlot} />
}

function Loaded({ injected, renderSlot }: { injected: ModelsSectionFace; renderSlot: ModelsRenderSlot }): ReactNode {
  const { controller, operations, schema, t, health } = injected
  const snapshot = injected.useSnapshot(value => value)
  const healthState = injected.useHealth(value => value)
  const state = { ...snapshot, rows: snapshot.rows.map(row => row.entry.provider === 'deepseek-account'
    ? { ...row, entry: { ...row.entry, displayName: t('deepSeekAccount') } } : row) }
  /** A new or failed surface waits for a current snapshot; background refreshes preserve its drafts. */
  const [hasReadySnapshot, setHasReadySnapshot] = useState(state.status === 'ready')
  if (state.status === 'ready' && !hasReadySnapshot) setHasReadySnapshot(true)
  if (state.status === 'error' && hasReadySnapshot) setHasReadySnapshot(false)
  /** Route id of the card whose editor is open. */
  const [editing, setEditing] = useState<string | undefined>(undefined)
  const [addStep, setAddStep] = useState<AddStep | undefined>(undefined)
  const [savedTarget, setSavedTarget] = useState<ProviderIdentity | undefined>(undefined)
  const [dismissedSetup, setDismissedSetup] = useState<ReadonlySet<string>>(() => new Set())
  /** Routes whose removal write runs; their cards stay hidden until the reload drops them. */
  const [removing, setRemoving] = useState<ReadonlySet<string>>(() => new Set())
  const [removed, setRemoved] = useState<ProviderIdentity | undefined>(undefined)
  const [removeFailure, setRemoveFailure] = useState<string | undefined>(undefined)
  const removal = useDeferredRemoval()

  const ready = (): boolean => controller.store.getSnapshot().status === 'ready'

  const announceSaved = (target: ProviderIdentity): void => {
    // Announced only once the refreshed directory is in the snapshot the
    // notice reads its name from: an apply can rename the route, and the
    // target captured when the card opened still carries the old name.
    void controller.load().then(() => {
      setSavedTarget(target)
    })
  }

  /**
   * Close a setup card, which owns none of the state above: dismissal is this
   * card's own — the provider falls back to an ordinary row for the rest of
   * the session, and reopens through Edit.
   */
  const closeSetup = (changed: boolean, target: ProviderIdentity): void => {
    setDismissedSetup(previous => new Set([...previous, target.provider]))
    if (changed) announceSaved(target)
  }

  const startRemoval = (target: EditorTarget): void => {
    setSavedTarget(undefined)
    setRemoveFailure(undefined)
    setRemoved({ provider: target.provider, displayName: target.displayName })
    if (editing === target.provider) setEditing(undefined)
    removal.remove(target.provider, () => {
      setRemoving(previous => new Set([...previous, target.provider]))
      void removeProviderProfile(operations, controller, target).then((failure) => {
        if (failure !== undefined) setRemoveFailure(`${providerCopy(t('removeFailed'), target)}: ${failure}`)
      }).finally(() => {
        setRemoving((previous) => {
          const next = new Set(previous)
          next.delete(target.provider)
          return next
        })
      })
    })
  }

  if (state.status === 'idle') void controller.load()
  if (state.status === 'error') {
    /* v8 ignore next -- an error status always carries text; the fallback satisfies the nullable type */
    const errorText = state.error ?? ''
    return (
      <SettingsPage title={t('title')} description={t('intro')}>
        <p className={styles['error']}>{`${t('loadFailed')}: ${errorText}`}</p>
        <Button onClick={() => { void controller.load() }}>{t('retry')}</Button>
      </SettingsPage>
    )
  }
  if (!hasReadySnapshot && state.status !== 'ready') {
    return <SettingsPage title={t('title')} description={t('intro')} />
  }

  // The saved provider as the directory currently names it. The route id is
  // what the apply cannot change, so it is what the notice is keyed by.
  const savedRow = savedTarget === undefined
    ? undefined
    : state.rows.find(row => row.entry.provider === savedTarget.provider)
  const savedIdentity = savedRow === undefined
    ? savedTarget
    : { provider: savedRow.entry.provider, displayName: savedRow.entry.displayName }

  const copy = { t, formatTime: timeFormatter(t('timeLocale')) }
  const healthViews = new Map<string, ProviderHealthView>(
    [...healthState.entries].map(([provider, entry]) => [provider, healthView(entry, copy)]),
  )
  // One fact decides both first-run postures on this page and the onboarding
  // step: whether the user already has a provider to talk to.
  const anyUsable = state.rows.some(providerUsable)
  const configured = state.rows.filter(row =>
    row.configured && removal.pending !== row.entry.provider && !removing.has(row.entry.provider))
  const piAi = state.namespaces.get('llm-pi-ai')
  const protocols = protocolChoices(piAi, schema)
  const otherOffered = piAi !== undefined && protocols.length > 0
  const addOffered = otherOffered || state.rows.some(row => state.namespaces.has(row.entry.settingsNs))
  const addEnabled = otherOffered || addableRows(state.rows, state.namespaces).length > 0
  const checkable = configured.filter(row => row.entry.active).map(row => row.entry.provider)

  const card = (row: ProviderRow): ReactNode => {
    const target = targetOf(row)
    const namespace = state.namespaces.get(target.settingsNs)
    /* v8 ignore next -- the join marks a row configured only when its namespace resolved */
    if (namespace === undefined) return null
    const error = row.entry.error === undefined
      ? null
      : <p role="alert" className={styles['error']}>{row.entry.error}</p>
    const seat = renderSlot(
      'settings.models.provider-card',
      { provider: row.entry, configured: row.configured, keyConfigured: keyConfiguredOf(row) },
      { entryKey: row.entry.settingsNs },
    )
    if (needsSetup(row, anyUsable) && !dismissedSetup.has(row.entry.provider)) {
      // First-run posture: the provider exists but has no key — the setup
      // card IS its presence on the page, until the user closes it.
      return (
        <li key={row.entry.provider} className={styles['setupCard']} data-settings-row={`provider:${row.entry.provider}`}>
          {error}
          {renderProviderEditor({
            target,
            namespace,
            schema,
            operations,
            t,
            readOnly: !state.writable,
            onClose: (changed) => { closeSetup(changed, target) },
          })}
          {seat}
        </li>
      )
    }
    const open = editing === row.entry.provider
    const entry = healthState.entries.get(row.entry.provider)
    const baseURL = row.entry.baseURL
    return (
      <li key={row.entry.provider}>
        <ProviderCard
          row={row}
          identity={target}
          t={t}
          health={healthViews.get(row.entry.provider)}
          onTest={healthState.available && row.entry.active ? () => { void health.check(row.entry.provider) } : undefined}
          testDisabled={entry?.kind === 'checking'}
          editOpen={open}
          editDisabled={!open && state.status !== 'ready'}
          onEdit={() => {
            if (!open && !ready()) return
            setSavedTarget(undefined)
            setEditing(open ? undefined : row.entry.provider)
          }}
          onDuplicate={otherOffered && baseURL !== undefined
            ? () => {
              setSavedTarget(undefined)
              setAddStep({
                kind: 'other',
                prefill: { name: t('copyName').replace('{name}', row.entry.displayName), baseURL, api: row.entry.api },
              })
            }
            : undefined}
          onRemove={row.removable ? () => { startRemoval(target) } : undefined}
          removesKey={target.credentialRef !== undefined}
          menuDisabled={!state.writable || state.status !== 'ready'}
        >
          {error}
          {seat}
          {open
            ? (
              <>
                {renderProviderEditor({
                  target,
                  namespace,
                  schema,
                  operations,
                  t,
                  readOnly: !state.writable,
                  onClose: (changed) => {
                    setEditing(undefined)
                    if (changed) announceSaved(target)
                  },
                })}
                {target.settingsNs === 'llm-pi-ai'
                  ? (
                    <SiteIconControls
                      settingsNs={target.settingsNs}
                      settingsPath={target.settingsPath}
                      icon={row.icon}
                      fetchIcon={healthState.available ? () => health.siteIcon(row.entry.provider) : undefined}
                      operations={operations}
                      reload={() => controller.load()}
                      readOnly={!state.writable}
                      t={t}
                    />
                  )
                  : null}
              </>
            )
            : null}
        </ProviderCard>
      </li>
    )
  }

  return (
    <SettingsPage
      title={t('title')}
      description={t('intro')}
      action={(
        <span className={styles['headerActions']}>
          {healthState.available
            ? (
              <Button
                disabled={healthState.checkingAll || checkable.length === 0}
                onClick={() => { void health.checkAll(checkable) }}
              >
                {healthState.checkingAll ? t('checkingAll') : t('checkAll')}
              </Button>
            )
            : null}
          {addOffered
            ? (
              <Button
                variant="primary"
                disabled={!state.writable || state.status !== 'ready' || !addEnabled}
                onClick={() => {
                  if (!ready()) return
                  setSavedTarget(undefined)
                  setAddStep({ kind: 'pick' })
                }}
              >
                {t('add')}
              </Button>
            )
            : null}
        </span>
      )}
    >
      {!state.writable && state.status === 'ready' ? <p className={styles['notice']}>{t('readOnly')}</p> : null}
      {savedIdentity === undefined
        ? null
        : (
          <p className={styles['savedNotice']} role="status" aria-live="polite">
            {providerCopy(t('savedProvider'), savedIdentity)}
          </p>
        )}
      {removeFailure === undefined ? null : <p role="alert" className={styles['error']}>{removeFailure}</p>}
      {renderSlot('settings.models.top', { health: healthViews })}
      <SettingsSection title={t('providersTitle')} description={t('providersDescription')}>
        {configured.length === 0
          ? <EmptyState title={t('providersEmpty')} description={t('providersEmptyHint')} />
          : <ul className={styles['rows']}>{configured.map(card)}</ul>}
      </SettingsSection>
      {renderSlot('settings.models.footer', { health: healthViews })}
      <AddProviderDialog
        step={addStep}
        onStep={setAddStep}
        onClose={() => { setAddStep(undefined) }}
        onConnected={(provider) => {
          setAddStep(undefined)
          announceSaved(provider)
        }}
        rows={state.rows}
        namespaces={state.namespaces}
        protocols={protocols}
        writable={state.writable}
        schema={schema}
        operations={operations}
        t={t}
        renderSlot={renderSlot}
      />
      <UndoToast
        removal={removal}
        text={removed === undefined ? '' : providerCopy(t('removedProvider'), removed)}
        undoLabel={t('undo')}
      />
    </SettingsPage>
  )
}
