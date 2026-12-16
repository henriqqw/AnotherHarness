/**
 * Models settings page: the `settings.models.top` area (Combos), then one
 * card per configured provider, then the `settings.models.footer` area
 * (Fallback for other models). The page header carries Add provider and Check
 * all. Rows retain the account-first order supplied by the store. A
 * whole-section provider without a configured key renders as its open setup
 * card instead of a card, but only in the first-run posture — no provider on
 * the page can serve requests yet — and only until the user closes that card.
 *
 * Add provider opens the two-step add card in place of the row editor; each
 * card kind owns its own open state, so closing one never discards a draft in
 * another. Health checks run only on Test, Check all, or a Connect, and their
 * results stay in memory. Remove asks first, then hides the card behind an
 * undo toast and writes when the toast ends, when the page unmounts, or when
 * another removal starts; Undo writes nothing. Every other mutation writes
 * through the wire, and the page re-renders from pushed invalidations or the
 * post-apply reload.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Button, EmptyState, IconPlusOutlineRegular, SettingsPage, SettingsSection, UndoToast, useDeferredRemoval,
} from '@squidharness/squid-client-ui-primitives'
import type { ModelCatalog } from '@squidharness/squid-api-remotes/client'
import type { ObservableSnapshot } from '@squidharness/squid-client-store'
import type { SettingsSectionOwnerProps } from '@squidharness/squid-client-ui-settings/client'
import type { InjectFace, PropsRenderSlots } from '@squidharness/squid-client-ui-slots'
// Type-only: pulls this package's SlotMap merge (the Models child slots).
import type {} from './slot-contract.ts'
import type { ModelsFooterOwnerProps } from './slot-contract.ts'
import { AddProvider } from './AddProvider.tsx'
import type { AddableProvider, AddStep } from './AddProvider.tsx'
import { healthDots } from './health-store.ts'
import type { ProviderHealthState, ProviderHealthStore } from './health-store.ts'
import { ProviderCard } from './ProviderCard.tsx'
import { providerCopy } from './provider-copy.ts'
import type { ProviderIdentity } from './provider-copy.ts'
import { deriveKeyRef, protocolChoices, providerUsable } from './store.ts'
import type { ModelsSettingsStore, ProviderRow } from './store.ts'
import type { ModelsOperations } from './operations.ts'
import type { SettingsSchemaOperations } from './schema-operations.ts'
import { ProviderEditor, type ProviderEditorProps } from './ProviderEditor.tsx'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

export { providerCopy, providerTargetLabel } from './provider-copy.ts'
export type { ProviderIdentity } from './provider-copy.ts'

/** Injected dependencies of {@link ModelsSection} (slot `inject`). */
export interface ModelsSectionInjected {
  /** The page store (loaded on mount, refreshed on pushed invalidations). */
  controller: ModelsSettingsStore
  /** The page's health results and the checks that fill them. */
  health: ProviderHealthStore
  hooks: {
    /** Page snapshot bound by the UI renderer as useSnapshot. */
    snapshot: ModelsSettingsStore['store']
    /** Health snapshot bound as useHealth. */
    health: ObservableSnapshot<ProviderHealthState>
    /** The Host model catalog, for model counts; null until loaded. Bound as useCatalog. */
    catalog: ObservableSnapshot<ModelCatalog | null>
  }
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
 * renderer erases the share boundary at the render call), the shell's owner
 * share, and the child-slot dispatch seat. The seat is required: the renderer
 * binds it at the render call itself — unlike the inject face it is never
 * absent at runtime — and a direct render that forgets it fails to compile
 * instead of mounting nothing.
 */
export type ModelsSectionProps = Partial<InjectFace<ModelsSectionInjected>>
  & Partial<SettingsSectionOwnerProps>
  & PropsRenderSlots<ModelsChildSlots>

type ModelsSectionFace = InjectFace<ModelsSectionInjected>

/** One existing row addressed by an editor action. */
interface EditorTarget extends ProviderIdentity {
  settingsNs: string
  settingsPath: readonly string[]
  /** Writable credential identified under this page's conventional reference. */
  credentialRef?: string
  /** The adapter reports this route as one it does not ship (see {@link ProviderEditorProps.declared}). */
  declared?: boolean
}

/** Values that vary around the shared provider-editor rendering. */
interface ProviderEditorRenderProps extends Pick<
  ProviderEditorProps,
  'namespace' | 'schema' | 'operations' | 't' | 'readOnly' | 'onClose' | 'onUnsavedChange' | 'defaultBaseURL' | 'siteIcon'
> {
  target: EditorTarget
}

/** Render an editor for either the setup posture or an open provider card. */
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
 * credential opens the setup card instead of showing a card. This is the
 * first-run posture alone — a user who can already reach some provider gets an
 * ordinary card with the missing-key dot, since nothing here is blocking them.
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
 * The provider-card seat's credential fact: the reference this page would use
 * for the row — the profile's `apiKeyEnv`, or the page's derived
 * `<ROUTE>_API_KEY` while the profile names none — confirmed configured. The
 * derived half is what keeps the seat consistent with the editor on the
 * add-provider draft, whose dormant row names no reference yet.
 */
function keyConfiguredOf(row: ProviderRow): boolean {
  return row.apiKeyEnv !== undefined
    ? row.credential?.configured === true
    : row.derivedCredential?.configured === true
}

function targetOf(row: ProviderRow): EditorTarget {
  const managedRef = deriveKeyRef(row.entry.provider)
  const credentialRef = row.apiKeyEnv === managedRef
    && row.credential?.configured === true
    && row.credential.writable
    ? managedRef
    : undefined
  return {
    provider: row.entry.provider,
    displayName: row.entry.displayName,
    settingsNs: row.entry.settingsNs,
    settingsPath: row.entry.settingsPath,
    ...credentialRef === undefined ? {} : { credentialRef },
    // Only declared routes may expose route-owned fields.
    ...row.entry.declared === true ? { declared: true } : {},
  }
}

/** The models each provider lists in the loaded catalog. */
function modelCounts(catalog: ModelCatalog | null): ReadonlyMap<string, number> {
  return new Map((catalog?.groups ?? []).map(group => [group.id, group.models.length]))
}

/**
 * Render the Models section content column.
 * @param props - slot-delivered injected dependencies and the shell's owner share.
 * @returns the section, or null while the shell has not injected yet.
 */
export function ModelsSection(props: ModelsSectionProps): ReactNode {
  const { controller, health, useSnapshot, useHealth, useCatalog, operations, schema, t, renderSlot } = props
  if (
    controller === undefined || health === undefined || useSnapshot === undefined || useHealth === undefined
    || useCatalog === undefined || operations === undefined || schema === undefined || t === undefined
  ) return null
  return (
    <Loaded
      injected={{ controller, health, useSnapshot, useHealth, useCatalog, operations, schema, t }}
      renderSlot={renderSlot}
      saved={props.saved}
      setUnsaved={props.setUnsaved}
    />
  )
}

/** Unsaved state of each form on the page; the page is unsaved while any is. */
type UnsavedSource = 'editor' | 'top' | 'footer'

function Loaded({ injected, renderSlot, saved, setUnsaved }: {
  injected: ModelsSectionFace
  renderSlot: ModelsRenderSlot
  saved: (() => void) | undefined
  setUnsaved: ((unsaved: boolean) => void) | undefined
}): ReactNode {
  const { controller, health, operations, schema, t } = injected
  const snapshot = injected.useSnapshot(value => value)
  const healthState = injected.useHealth(value => value)
  const catalog = injected.useCatalog(value => value)
  const state = { ...snapshot, rows: snapshot.rows.map(row => row.entry.provider === 'deepseek-account'
    ? { ...row, entry: { ...row.entry, displayName: t('deepSeekAccount') } } : row) }
  /** A new or failed surface waits for a current snapshot; background refreshes preserve its drafts. */
  const [hasReadySnapshot, setHasReadySnapshot] = useState(state.status === 'ready')
  if (state.status === 'ready' && !hasReadySnapshot) setHasReadySnapshot(true)
  if (state.status === 'error' && hasReadySnapshot) setHasReadySnapshot(false)
  const [editing, setEditing] = useState<EditorTarget | undefined>(undefined)
  const [addStep, setAddStep] = useState<AddStep | undefined>(undefined)
  const [addBusy, setAddBusy] = useState(false)
  const [savedTarget, setSavedTarget] = useState<ProviderIdentity | undefined>(undefined)
  const [dismissedSetup, setDismissedSetup] = useState<ReadonlySet<string>>(() => new Set())
  const [removal, setRemoval] = useState<EditorTarget | undefined>(undefined)
  const [removeFailure, setRemoveFailure] = useState<{ target: ProviderIdentity; message: string } | undefined>(undefined)
  const deferred = useDeferredRemoval()

  // The page is unsaved while any of its forms is; the shell hears only the union.
  const unsavedSources = useRef(new Set<UnsavedSource>())
  const reportUnsaved = useCallback((source: UnsavedSource, unsaved: boolean): void => {
    const sources = unsavedSources.current
    const before = sources.size > 0
    if (unsaved) sources.add(source)
    else sources.delete(source)
    if (before !== sources.size > 0) setUnsaved?.(sources.size > 0)
  }, [setUnsaved])
  const editorUnsaved = useCallback((unsaved: boolean) => { reportUnsaved('editor', unsaved) }, [reportUnsaved])
  const topUnsaved = useCallback((unsaved: boolean) => { reportUnsaved('top', unsaved) }, [reportUnsaved])
  const footerUnsaved = useCallback((unsaved: boolean) => { reportUnsaved('footer', unsaved) }, [reportUnsaved])
  useEffect(() => () => { if (unsavedSources.current.size > 0) setUnsaved?.(false) }, [setUnsaved])

  const announceSaved = (target: ProviderIdentity): void => {
    // Announced only once the refreshed directory is in the snapshot the
    // notice reads its name from: an apply can rename the route, and the
    // target captured when the card opened still carries the old name.
    void controller.load().then(() => {
      setSavedTarget(target)
      saved?.()
    })
  }

  const closeAdd = (): void => {
    setAddStep(undefined)
    setAddBusy(false)
  }

  const closeEditor = (changed: boolean, target: ProviderIdentity): void => {
    setEditing(undefined)
    if (changed) announceSaved(target)
  }

  /**
   * Close a setup card, which owns none of the state above: the row-editor
   * and add cards each own one of those, so clearing them here would discard
   * a draft the user opened beside this card. Dismissal is this card's own —
   * the provider falls back to an ordinary card for the rest of the session,
   * and reopens through Edit.
   */
  const closeSetup = (changed: boolean, target: ProviderIdentity): void => {
    setDismissedSetup(previous => new Set([...previous, target.provider]))
    if (changed) announceSaved(target)
  }

  /** Hide the card now and write its removal once the undo window ends. */
  const startRemoval = (target: EditorTarget): void => {
    setSavedTarget(undefined)
    setRemoveFailure(undefined)
    if (editing?.provider === target.provider) setEditing(undefined)
    setRemoval(target)
    deferred.remove(target.provider, () => {
      void removeProviderProfile(operations, controller, target).then((failure) => {
        if (failure !== undefined) setRemoveFailure({ target, message: failure })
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
        <div>
          <Button variant="outline" onClick={() => { void controller.load() }}>{t('retry')}</Button>
        </div>
      </SettingsPage>
    )
  }
  if (!hasReadySnapshot && state.status !== 'ready') {
    return <SettingsPage title={t('title')} description={t('intro')} />
  }

  // The saved provider as the directory currently names it. The route id is
  // what the apply cannot change, so it is what the notice is keyed by; a row
  // the same apply removed keeps the captured identity, since nothing newer
  // exists to name it with.
  const savedRow = savedTarget === undefined
    ? undefined
    : state.rows.find(row => row.entry.provider === savedTarget.provider)
  const savedIdentity = savedRow === undefined
    ? savedTarget
    : { provider: savedRow.entry.provider, displayName: savedRow.entry.displayName }

  // One fact decides both first-run postures on this page and the onboarding
  // step: whether the user already has a provider to talk to.
  const anyUsable = state.rows.some(providerUsable)
  const configured = state.rows.filter(row => row.configured && row.entry.provider !== deferred.pending)
  const addable: AddableProvider[] = state.rows.flatMap((row) => {
    const namespace = state.namespaces.get(row.entry.settingsNs)
    return namespace === undefined || row.configured ? [] : [{ row, namespace }]
  })
  // Hand-declared routes live in the pi-ai namespace, which is also the only
  // one whose schema names the protocols one may speak; without it mounted
  // there is nothing to declare and Other is not offered.
  const piAi = state.namespaces.get('llm-pi-ai')
  const protocols = protocolChoices(piAi, schema)
  const addOffered = addable.length > 0 || (piAi !== undefined && protocols.length > 0)
  const ready = state.status === 'ready'
  const counts = modelCounts(catalog)
  const areaProps: Omit<ModelsFooterOwnerProps, 'setUnsaved'> = { health: healthDots(healthState), saved }
  const checkable = configured.filter(row => row.entry.active).map(row => row.entry.provider)

  const seat = (row: ProviderRow): ReactNode => renderSlot(
    'settings.models.provider-card',
    { provider: row.entry, configured: row.configured, keyConfigured: keyConfiguredOf(row) },
    { entryKey: row.entry.settingsNs },
  )

  const openAdd = (step: AddStep): void => {
    if (controller.store.getSnapshot().status !== 'ready') return
    setSavedTarget(undefined)
    // One card at a time: the row editor closes with whatever it held.
    setEditing(undefined)
    setAddStep(step)
  }

  const header = (
    <>
      <Button
        variant="outline"
        disabled={healthState.checkingAll || checkable.length === 0}
        onClick={() => { void health.checkAll(checkable) }}
      >
        {healthState.checkingAll ? t('checkingAll') : t('checkAll')}
      </Button>
      {addOffered
        ? (
          <Button
            variant="primary"
            disabled={!state.writable || !ready || addStep !== undefined}
            onClick={() => { openAdd({ step: 'pick' }) }}
          >
            <IconPlusOutlineRegular size={14} />
            {t('add')}
          </Button>
        )
        : null}
    </>
  )

  return (
    <SettingsPage title={t('title')} description={t('intro')} action={header}>
      {!state.writable && ready ? <p className={styles['notice']}>{t('readOnly')}</p> : null}
      {savedIdentity === undefined
        ? null
        : (
          <p className={styles['savedNotice']} role="status" aria-live="polite">
            {providerCopy(t('savedProvider'), savedIdentity)}
          </p>
        )}
      {removeFailure === undefined
        ? null
        : (
          <p className={styles['error']} role="alert">
            {`${providerCopy(t('removeFailed'), removeFailure.target)}: ${removeFailure.message}`}
          </p>
        )}
      {renderSlot('settings.models.top', { ...areaProps, setUnsaved: topUnsaved })}
      <SettingsSection title={t('providersTitle')} description={t('providersDescription')}>
        {addStep === undefined
          ? null
          : (
            <AddProvider
              step={addStep}
              onStep={setAddStep}
              addable={addable}
              lookup={(provider) => {
                const row = state.rows.find(candidate => candidate.entry.provider === provider)
                const namespace = row === undefined ? undefined : state.namespaces.get(row.entry.settingsNs)
                return row === undefined || namespace === undefined ? undefined : { row, namespace }
              }}
              piAi={piAi}
              protocols={protocols}
              taken={state.rows.map(row => row.entry.provider)}
              schema={schema}
              operations={operations}
              t={t}
              readOnly={!state.writable || addBusy}
              onClose={(connected) => {
                closeAdd()
                if (connected === undefined) return
                // A known provider is checked once: its listing answers from
                // the catalog without contacting the provider.
                void controller.load().then(() => { if (connected !== '') void health.check(connected) })
              }}
              onBusyChange={setAddBusy}
              renderSeat={seat}
            />
          )}
        {configured.length === 0 && addStep === undefined
          ? (
            <EmptyState
              title={t('providersEmpty')}
              description={t('providersEmptyDescription')}
              action={addOffered && state.writable
                ? <Button variant="primary" onClick={() => { openAdd({ step: 'pick' }) }}>{t('add')}</Button>
                : undefined}
            />
          )
          : null}
        {configured.map((row) => {
          const target = targetOf(row)
          const namespace = state.namespaces.get(target.settingsNs)
          /* v8 ignore next -- the join marks a row configured only when its namespace resolved */
          if (namespace === undefined) return null
          const error = row.entry.error === undefined
            ? null
            : <p role="alert" className={styles['error']}>{row.entry.error}</p>
          const icon = schema.getPath(namespace.value, [...row.entry.settingsPath, 'icon'])
          const siteIcon = namespace.ns === 'llm-pi-ai' && row.entry.active
            ? (provider: string) => operations.siteIcon(provider)
            : undefined
          if (needsSetup(row, anyUsable) && !dismissedSetup.has(row.entry.provider)) {
            // First-run posture: the provider exists but has no key — the
            // setup card IS its presence on the page, until the user closes it.
            return (
              <div key={row.entry.provider} className={styles['setupCard']} data-settings-row={`provider:${row.entry.provider}`}>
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
                {seat(row)}
              </div>
            )
          }
          const open = addStep === undefined && editing?.provider === row.entry.provider
          return (
            <ProviderCard
              key={row.entry.provider}
              row={row}
              target={target}
              icon={typeof icon === 'string' ? icon : undefined}
              modelCount={counts.get(row.entry.provider)}
              health={healthState.results[row.entry.provider]}
              t={t}
              open={open}
              editDisabled={!open && !ready}
              writeDisabled={!state.writable || !ready}
              duplicable={piAi !== undefined && protocols.length > 0 && row.entry.baseURL !== undefined}
              onTest={() => { void health.check(row.entry.provider) }}
              onEdit={() => {
                if (!open && controller.store.getSnapshot().status !== 'ready') return
                setSavedTarget(undefined)
                // One card at a time: the add card closes with whatever it
                // held, since closing either card would otherwise discard the
                // other's draft.
                closeAdd()
                setEditing(open ? undefined : target)
              }}
              onDuplicate={() => {
                openAdd({
                  step: 'other',
                  initial: {
                    displayName: providerCopy(t('duplicateName'), { provider: row.entry.displayName, displayName: row.entry.displayName }),
                    /* v8 ignore next -- Duplicate is offered only for a route with an endpoint */
                    ...row.entry.baseURL === undefined ? {} : { baseURL: row.entry.baseURL },
                    ...row.entry.api === undefined ? {} : { protocol: row.entry.api },
                  },
                })
              }}
              onRemove={() => {
                if (controller.store.getSnapshot().status !== 'ready') return
                startRemoval(target)
              }}
            >
              {error}
              {seat(row)}
              {open
                ? renderProviderEditor({
                  target,
                  namespace,
                  schema,
                  operations,
                  t,
                  readOnly: !state.writable,
                  onClose: (changed) => { closeEditor(changed, target) },
                  onUnsavedChange: editorUnsaved,
                  defaultBaseURL: row.entry.baseURL,
                  siteIcon,
                })
                : null}
            </ProviderCard>
          )
        })}
      </SettingsSection>
      {renderSlot('settings.models.footer', { ...areaProps, setUnsaved: footerUnsaved })}
      {removal === undefined
        ? null
        : <UndoToast removal={deferred} text={providerCopy(t('removedProvider'), removal)} undoLabel={t('undo')} />}
    </SettingsPage>
  )
}
