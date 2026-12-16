import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import type { ClientEntryState } from '@squidharness/squid-client-modules/client'
import type { ObservableSnapshot } from '@squidharness/squid-client-store'
import type { PluginInventorySnapshot } from '@squidharness/squid-api-remotes/client'
import type { LocalizedText, PluginCategory } from '@squidharness/squid-package-manifest'
import {
  EmptyState,
  IconChevronDownOutlineRegular,
  IconSearchOutlineRegular,
  Menu,
  Pill,
  SettingsCard,
  StateDot,
  Tag,
} from '@squidharness/squid-client-ui-primitives'
import type { StateDotState, TagTone } from '@squidharness/squid-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import { CATEGORY_KEYS, type CategoryGroup, type PluginInventoryLocaleKey } from './locales.ts'
import css from './PluginInventorySettingsTab.module.css'

type PluginInventoryEntry = PluginInventorySnapshot['entries'][number]
type AgentPresetGroup = NonNullable<PluginInventorySnapshot['agentPresets']>[number]
type AgentPresetRow = AgentPresetGroup['rows'][number]

/** Registration-side Remote face used by the section. */
export interface PluginInventorySettingsTabInjected {
  /** Resolve local package text in the current Client locale at render time. */
  resolveText: (text: LocalizedText) => string
  /** Page-local module synchronization, independent from the Host inventory. */
  hooks: { clientSync: ObservableSnapshot<ClientEntryState> }
  /** Retry the latest client graph without changing the Host composition. */
  retryClient: () => void
  /** Read a current Host inventory snapshot. */
  list: () => Promise<PluginInventorySnapshot>
  /**
   * Display name for one preset: shipped presets resolve through the
   * agent-preset dictionaries, user-authored ones keep their own metadata.
   */
  presetName: (preset: AgentPresetGroup) => string
}
type PluginFiberPhase = PluginInventoryEntry['fiberPhase']

/** Full component props assembled by the Settings slot renderer. */
export type PluginInventorySettingsTabProps =
  PropsRuntime<'settings.plugins.tab'>
  & PropsLocale<'settings.pluginInventory'>
  & InjectFace<PluginInventorySettingsTabInjected>

type Translate = PluginInventorySettingsTabProps['t']

type ViewState =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly snapshot: PluginInventorySnapshot }

const PHASE_KEYS = {
  pending: 'pending',
  loading: 'loadingPhase',
  active: 'active',
  failed: 'failed',
  unloading: 'unloading',
} satisfies Record<Exclude<PluginFiberPhase, null>, PluginInventoryLocaleKey>

/** Placeholder cards the loading skeleton lays out in the cards grid. */
const SKELETON_CARDS = [0, 1, 2, 3] as const

/** Localized accessible label for one root Fiber phase. */
function phaseLabel(phase: PluginFiberPhase, t: Translate): string {
  return phase === null ? t('unobserved') : t(PHASE_KEYS[phase])
}

/** Compact technical names for Settings without changing their module identity. */
function moduleShortName(moduleName: string): string {
  const unscoped = moduleName.startsWith('@') ? moduleName.slice(moduleName.indexOf('/') + 1) : moduleName
  return unscoped
    .replace(/^cordis:/, '')
    .replace(/^cordis-plugin-/, '')
    .replace(/^squid-(?:host-|client-)?/, '')
}

/** Display an entry identity without the composition-only `include:` marker. */
function entrySubtitle(entryId: string): string {
  return entryId.replace(/^include:/, '')
}

/** Whether a card shows its entry id: the id exists and, without its `include:` marker, differs from the title. */
function idAddsToTitle(entryId: string | null, title: string): entryId is string {
  return entryId !== null && entrySubtitle(entryId) !== title
}

/** Accessible card name: the title, the complete entry id when the card shows one, then the enablement state. */
function cardLabel(title: string, entryId: string | null, state: string): string {
  return idAddsToTitle(entryId, title) ? `${title}, ${entryId}, ${state}` : `${title}, ${state}`
}

/** Preserve translated titles and shorten literal package or module name fallbacks in Settings. */
function pluginText(row: PluginInventoryEntry | AgentPresetRow, resolveText: PluginInventorySettingsTabInjected['resolveText']) {
  const title = row.meta?.title
  return {
    title: typeof title === 'object' ? resolveText(title) : moduleShortName(title ?? row.moduleName),
    description: row.meta?.description === undefined ? undefined : resolveText(row.meta.description) || undefined,
  }
}

/** Match translated text alongside the row's technical module and entry identities. */
function matches(row: PluginInventoryEntry | AgentPresetRow, normalizedQuery: string, resolveText: PluginInventorySettingsTabInjected['resolveText']): boolean {
  if (normalizedQuery.length === 0) return true
  const { title, description } = pluginText(row, resolveText)
  return [row.moduleName, row.entryId, title, description]
    .some(value => value?.toLocaleLowerCase().includes(normalizedQuery))
}

/** The roster row shown when the preset switcher has no explicit choice. */
function fallbackPreset(presets: readonly AgentPresetGroup[]): AgentPresetGroup | undefined {
  return presets.find(preset => preset.isDefault) ?? presets[0]
}

/** The switcher's display label for one preset. */
function presetLabel(preset: AgentPresetGroup, t: Translate, presetName: (preset: AgentPresetGroup) => string): string {
  const name = presetName(preset)
  if (preset.broken !== undefined) return t('presetOptionBroken', { name })
  if (preset.isDefault) return t('presetOptionDefault', { name })
  return name
}

/** Why a row that is not plainly enabled is off, or failed, as the card states it. */
type RowReason =
  | { readonly kind: 'failed'; readonly error: string | undefined }
  | { readonly kind: 'condition'; readonly condition: string | undefined }
  | { readonly kind: 'preset' }
  | { readonly kind: 'profile' }

/** The reason line of a card that is not plainly enabled. */
function ReasonLine({ reason, t }: { readonly reason: RowReason; readonly t: Translate }): ReactNode {
  switch (reason.kind) {
    case 'failed':
      return (
        <p className={css.reason} data-plugin-reason="failed" data-failed="true">
          {reason.error === undefined ? t('reasonFailedUnknown') : t('reasonFailed', { error: reason.error })}
        </p>
      )
    case 'condition':
      return (
        <p className={css.reason} data-plugin-reason="condition">
          {reason.condition === undefined ? t('reasonConditionGroup') : (
            <>{t('reasonCondition')} <code className={css.code}>{reason.condition}</code></>
          )}
        </p>
      )
    case 'preset':
      return <p className={css.reason} data-plugin-reason="preset">{t('presetProvidedDetail')}</p>
    case 'profile':
      return <p className={css.reason} data-plugin-reason="profile">{t('reasonProfile')}</p>
  }
}

/**
 * One expandable plugin card: the localized title with the module name
 * beneath, one state badge, the reason a row is off, and its details on demand.
 */
function PluginCard({
  rowKey, moduleName, title, description, metadataError, entryId, badge, dot, reason, ariaLabel, failed, expanded, onToggle, t, children,
}: {
  readonly rowKey: string
  readonly moduleName: string
  readonly title: string
  readonly description: string | undefined
  readonly metadataError: string | undefined
  readonly entryId: string | null
  readonly badge: ReactNode
  readonly dot: ReactNode
  readonly reason: RowReason | undefined
  readonly ariaLabel: string
  readonly failed: boolean
  readonly expanded: string | null
  readonly onToggle: (key: string) => void
  readonly t: Translate
  readonly children: ReactNode
}): ReactNode {
  const open = expanded === rowKey
  const detailId = `plugin-details-${encodeURIComponent(rowKey)}`
  const descriptionId = useId()
  return (
    <li
      className={css.item}
      data-plugin-entry={entryId ?? undefined}
      data-plugin-module={moduleName}
      data-failed={failed ? 'true' : undefined}
      data-open={open ? 'true' : undefined}
    >
      <SettingsCard
        anchor={`plugin:${rowKey}`}
        className={[css.card, open && css.open, failed && css.failedCard].filter(Boolean).join(' ')}
        title={title}
        description={moduleName}
        badge={badge}
        actions={(
          <>
            {dot}
            <button
              className={css.cardToggle}
              type="button"
              aria-expanded={open}
              aria-controls={detailId}
              aria-label={ariaLabel}
              aria-describedby={description === undefined ? undefined : descriptionId}
              onClick={() => { onToggle(rowKey) }}
            >
              <IconChevronDownOutlineRegular className={css.chevron} size={12} aria-hidden="true" />
            </button>
          </>
        )}
      >
        {description === undefined && reason === undefined && metadataError === undefined && !open ? undefined : (
          <>
            {description === undefined ? null : <p className={css.cardDescription} id={descriptionId}>{description}</p>}
            {reason === undefined ? null : <ReasonLine reason={reason} t={t} />}
            {metadataError === undefined ? null : <p className={css.brokenNote} role="status" data-package-meta-error>{metadataError}</p>}
            {open ? <div className={css.cardDetails} id={detailId}>{children}</div> : null}
          </>
        )}
      </SettingsCard>
    </li>
  )
}

/** Detail rows shared by every card: the Loader identity, then labeled facts. */
function CardFacts({ moduleName, moduleLabel, entryId, facts }: {
  readonly moduleName: string
  readonly moduleLabel: string
  readonly entryId: string | null
  readonly facts: readonly (readonly [label: string, value: ReactNode])[]
}): ReactNode {
  return (
    <>
      {entryId === null ? null : <code className={css.entryValue} data-loader-entry>{entryId}</code>}
      <dl className={css.details}>
        <div>
          <dt>{moduleLabel}</dt>
          <dd>{moduleName}</dd>
        </div>
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}

/* `pending` is the only dotted phase with no work under way. `loading` and
 * `unloading` are both live transitions the Host is running — an async
 * disposer can hold `unloading` for a while — so both animate. `active` and
 * `failed` carry no dot: a settled enabled row needs no marker, and a failed
 * row has the failure tag. */
const PHASE_DOT_STATES = {
  pending: 'idle',
  loading: 'ongoing',
  unloading: 'ongoing',
} as const satisfies Partial<Record<NonNullable<PluginFiberPhase>, StateDotState>>

/** A live root-fiber phase the row marks with a dot. */
type DotPhase = keyof typeof PHASE_DOT_STATES

/** Whether a live root-fiber phase carries a dot of its own. */
function showsPhaseDot(phase: PluginFiberPhase): phase is DotPhase {
  return phase === 'pending' || phase === 'loading' || phase === 'unloading'
}

/** Status dot naming a live root-fiber phase; rows without a dotted phase show none. */
function PhaseDot({ phase, t }: { readonly phase: DotPhase; readonly t: Translate }): ReactNode {
  const status = phaseLabel(phase, t)
  /* StateDot is aria-hidden, so the phase name lives on this wrapper. */
  return (
    <span className={css.phaseDot} role="img" aria-label={status} title={status}>
      <StateDot state={PHASE_DOT_STATES[phase]} />
    </span>
  )
}

/** Enablement states one inventory row can report. */
type EnablementKind = 'enabled' | 'disabled' | 'conditional' | 'preset' | 'failed'

const TAG_TONES = {
  disabled: 'neutral',
  conditional: 'warning',
  preset: 'info',
  failed: 'danger',
} as const satisfies Record<Exclude<EnablementKind, 'enabled'>, TagTone>

const STATE_TAG_KEYS = {
  enabled: 'enabledTag',
  disabled: 'disabledTag',
  conditional: 'conditionalTag',
  preset: 'presetEnabledTag',
  failed: 'failedTag',
} as const satisfies Record<EnablementKind, PluginInventoryLocaleKey>

/** Enablement tag for the states that depart from the default; a plainly enabled row carries none. */
function StateTag({ kind, label }: { readonly kind: EnablementKind; readonly label: string }): ReactNode {
  return kind === 'enabled' ? null : <Tag tone={TAG_TONES[kind]}>{label}</Tag>
}

/** Plugin categories in display order; Other, last, collects untagged and unknown ones. */
const CATEGORIES = [
  'models', 'tools', 'context', 'sessions', 'agents', 'interface', 'integrations',
] as const satisfies readonly PluginCategory[]


/** The category group one row lists under; a missing or unknown category is Other. */
function categoryOf(row: PluginInventoryEntry | AgentPresetRow): CategoryGroup {
  return CATEGORIES.find(category => category === row.meta?.category) ?? 'other'
}

/**
 * Split rows into category groups in display order, keeping each group's rows
 * in their incoming order.
 */
function byCategory<Row extends { readonly row: PluginInventoryEntry | AgentPresetRow }>(
  rows: readonly Row[],
): [CategoryGroup, Row[]][] {
  const found = new Map<CategoryGroup, Row[]>()
  for (const item of rows) {
    const category = categoryOf(item.row)
    const list = found.get(category)
    if (list === undefined) found.set(category, [item])
    else list.push(item)
  }
  return [...CATEGORIES, 'other' as const].flatMap((category): [CategoryGroup, Row[]][] => {
    const list = found.get(category)
    return list === undefined ? [] : [[category, list]]
  })
}

/** State chips, in display order. */
const STATE_FILTERS = ['all', 'enabled', 'disabled', 'failed'] as const

/** A state chip: every row, or one of the three states a row reports. */
type StateFilter = typeof STATE_FILTERS[number]

const STATE_FILTER_KEYS = {
  all: 'filterAll',
  enabled: 'filterEnabled',
  disabled: 'filterDisabled',
  failed: 'filterFailed',
} as const satisfies Record<StateFilter, PluginInventoryLocaleKey>

/** The state chip a row answers to: a conditional or preset-provided row is off here. */
function stateOf(kind: EnablementKind): Exclude<StateFilter, 'all'> {
  return kind === 'enabled' || kind === 'failed' ? kind : 'disabled'
}

/** Enablement of one row of the inspected preset. */
function presetRowKind(row: AgentPresetRow): EnablementKind {
  if (row.fiberPhase === 'failed') return 'failed'
  return row.enabled === true ? 'enabled' : row.enabled === false ? 'disabled' : 'conditional'
}

/** Enablement of one global row; a row presets enable is preset-provided. */
function globalRowKind(entry: PluginInventoryEntry, providers: readonly AgentPresetGroup[] | undefined): EnablementKind {
  if (entry.fiberPhase === 'failed') return 'failed'
  if (providers !== undefined) return 'preset'
  return entry.enabled ? 'enabled' : 'disabled'
}

/** Why a row that is not plainly enabled is off, from its kind, condition, and load error. */
function reasonOf(
  kind: EnablementKind, row: { readonly condition?: string; readonly loadError?: string },
): RowReason | undefined {
  switch (kind) {
    case 'enabled': return undefined
    case 'failed': return { kind: 'failed', error: row.loadError }
    case 'preset': return { kind: 'preset' }
    case 'conditional': return { kind: 'condition', condition: row.condition }
    case 'disabled': return row.condition === undefined ? { kind: 'profile' } : { kind: 'condition', condition: row.condition }
  }
}

/** Render the read-only plugin inventory: agent presets first, then the global plane, each grouped by category. */
export function PluginInventorySettingsTab(
  { list, presetName, resolveText, t, useClientSync, retryClient }: PluginInventorySettingsTabProps,
): ReactNode {
  const clientSync = useClientSync(snapshot => snapshot)
  const sectionId = useId()
  const [request, setRequest] = useState(0)
  const [query, setQuery] = useState('')
  const [stateFilter, setStateFilter] = useState<StateFilter>('all')
  const [categoryFilter, setCategoryFilter] = useState<CategoryGroup | 'all'>('all')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [chosenPreset, setChosenPreset] = useState<string | null>(null)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [presetOpen, setPresetOpen] = useState<boolean | null>(null)
  const [globalOpen, setGlobalOpen] = useState<boolean | null>(null)
  const [state, setState] = useState<ViewState>({ status: 'loading' })

  useEffect(() => {
    let current = true
    void Promise.resolve().then(() => list()).then(
      (snapshot) => { if (current) setState({ status: 'ready', snapshot }) },
      () => { if (current) setState({ status: 'error' }) },
    )
    return () => { current = false }
  }, [list, request])

  const normalizedQuery = query.trim().toLocaleLowerCase()
  const narrowing = normalizedQuery.length > 0 || stateFilter !== 'all' || categoryFilter !== 'all'
  const snapshot = state.status === 'ready' ? state.snapshot : undefined
  const presets = snapshot?.agentPresets ?? []
  const selected = presets.find(preset => preset.id === chosenPreset) ?? fallbackPreset(presets)

  /** Presets that actually enable a module, keyed by module name. */
  const enabledIn = useMemo(() => {
    const found = new Map<string, [AgentPresetGroup, ...AgentPresetGroup[]]>()
    for (const preset of presets) {
      for (const row of preset.rows) {
        if (row.enabled !== true) continue
        const groups = found.get(row.moduleName)
        if (groups === undefined) found.set(row.moduleName, [preset])
        else if (!groups.includes(preset)) groups.push(preset)
      }
    }
    return found
  }, [presets])

  const entries = snapshot?.entries ?? []
  /** Presets that provide a globally disabled entry. */
  const providersOf = (entry: PluginInventoryEntry) => entry.enabled ? undefined : enabledIn.get(entry.moduleName)
  /** Categories the inventory holds, in display order, for the category chips. */
  const categories = byCategory([
    ...entries.map(row => ({ row })),
    ...presets.flatMap(preset => preset.rows.map(row => ({ row }))),
  ]).map(([category]) => category)

  const visible = (row: PluginInventoryEntry | AgentPresetRow, kind: EnablementKind): boolean =>
    (stateFilter === 'all' || stateOf(kind) === stateFilter)
    && (categoryFilter === 'all' || categoryOf(row) === categoryFilter)
    && matches(row, normalizedQuery, resolveText)
  const rowMatch = (row: AgentPresetRow): boolean => visible(row, presetRowKind(row))
  // Failures lead each category of the global plane.
  const globalRows = [
    ...entries.filter(entry => entry.fiberPhase === 'failed'),
    ...entries.filter(entry => entry.fiberPhase !== 'failed'),
  ].filter(entry => visible(entry, globalRowKind(entry, providersOf(entry)))).map(row => ({ row }))
  const globalCount = globalRows.length
  const failedCount = globalRows.filter(({ row }) => row.fiberPhase === 'failed').length
  const selectedRows = selected === undefined
    ? []
    : selected.rows.map((row, index) => ({ row, index })).filter(({ row }) => rowMatch(row))
  const otherPresetMatches = narrowing
    ? presets.filter(preset => preset !== selected && preset.rows.some(rowMatch))
    : []
  const otherMatchCount = otherPresetMatches
    .reduce((total, preset) => total + preset.rows.filter(rowMatch).length, 0)

  // The preset group starts open and the larger global plane folded; a search or filter opens both for as long as it lasts.
  const presetEffectiveOpen = narrowing || (presetOpen ?? true)
  const globalEffectiveOpen = narrowing || (globalOpen ?? false)
  const nothingMatches = narrowing && globalCount === 0 && selectedRows.length === 0
    && otherPresetMatches.length === 0

  const retry = (): void => {
    setState({ status: 'loading' })
    setRequest(value => value + 1)
  }
  const toggleRow = (key: string): void => {
    setExpanded(current => current === key ? null : key)
  }

  /** One category heading and its cards. */
  const categoryBlock = (category: CategoryGroup, cards: ReactNode): ReactNode => (
    <div key={category} className={css.category} data-plugin-category={category}>
      <h4 className={css.categoryTitle}>{t(CATEGORY_KEYS[category])}</h4>
      <ul className={css.cards}>{cards}</ul>
    </div>
  )

  /** One row of the selected preset, with its state badge, reason, and detail facts. */
  const presetRowCard = (preset: AgentPresetGroup, row: AgentPresetRow, index: number): ReactNode => {
    const key = `preset:${preset.id}:${String(index)}`
    const { title, description } = pluginText(row, resolveText)
    const kind = presetRowKind(row)
    const stateText = t(STATE_TAG_KEYS[kind])
    return (
      <PluginCard
        key={key}
        rowKey={key}
        moduleName={row.moduleName}
        title={title}
        description={description}
        metadataError={row.meta?.error === undefined ? undefined : t('metadataError', { error: row.meta.error })}
        entryId={row.entryId}
        failed={kind === 'failed'}
        expanded={expanded}
        onToggle={toggleRow}
        t={t}
        ariaLabel={cardLabel(title, row.entryId, stateText)}
        reason={reasonOf(kind, row)}
        badge={<StateTag kind={kind} label={stateText} />}
        dot={row.enabled === true && showsPhaseDot(row.fiberPhase) ? <PhaseDot phase={row.fiberPhase} t={t} /> : null}
      >
        <CardFacts
          moduleName={row.moduleName}
          moduleLabel={t('moduleLabel')}
          entryId={row.entryId}
          facts={[
            [t('fromPreset'), presetName(preset)],
            [t('configuration'), stateText],
            ...row.fiberPhase === null ? [] : [[t('runtime'), phaseLabel(row.fiberPhase, t)] as const],
            ...row.condition === undefined ? [] : [[t('condition'), <code key="condition">{row.condition}</code>] as const],
          ]}
        />
      </PluginCard>
    )
  }

  /** One global-plane row; a preset-provided row carries the presets that enable it. */
  const globalRowCard = (entry: PluginInventoryEntry): ReactNode => {
    const key = `global:${entry.entryId}`
    const providers = providersOf(entry)
    const { title, description } = pluginText(entry, resolveText)
    const kind = globalRowKind(entry, providers)
    const stateText = t(STATE_TAG_KEYS[kind])
    return (
      <PluginCard
        key={key}
        rowKey={key}
        moduleName={entry.moduleName}
        title={title}
        description={description}
        metadataError={entry.meta?.error === undefined ? undefined : t('metadataError', { error: entry.meta.error })}
        entryId={entry.entryId}
        failed={kind === 'failed'}
        expanded={expanded}
        onToggle={toggleRow}
        t={t}
        ariaLabel={cardLabel(title, entry.entryId, stateText)}
        reason={reasonOf(kind, entry)}
        badge={<StateTag kind={kind} label={stateText} />}
        dot={entry.enabled && showsPhaseDot(entry.fiberPhase) ? <PhaseDot phase={entry.fiberPhase} t={t} /> : null}
      >
        <CardFacts
          moduleName={entry.moduleName}
          moduleLabel={t('moduleLabel')}
          entryId={entry.entryId}
          facts={providers !== undefined
            ? [
              [t('configuration'), t('presetProvidedDetail')],
              [t('enabledIn'), (
                <span className={css.enabledIn}>
                  <span>{providers.map(preset => presetName(preset)).join(' · ')}</span>
                  <button
                    type="button"
                    className={css.jumpLink}
                    onClick={() => { setChosenPreset(providers[0].id) }}
                  >
                    {t('viewInPreset')}
                  </button>
                </span>
              )],
            ]
            : [
              [t('configuration'), t(entry.enabled ? 'enabledTag' : 'disabledTag')],
              ...entry.enabled ? [[t('runtime'), phaseLabel(entry.fiberPhase, t)] as const] : [],
              ...entry.condition === undefined ? [] : [[t('condition'), <code key="condition">{entry.condition}</code>] as const],
            ]}
        />
      </PluginCard>
    )
  }

  return (
    <div className={css.section} aria-busy={state.status === 'loading'}>
      {clientSync.syncing ? (
        <p className={`${css.status} ${css.statusWithDot}`} role="status">
          <StateDot state="ongoing" />{t('clientSyncing')}
        </p>
      ) : null}
      {clientSync.failures.length === 0 ? null : (
        <div className={css.failure} data-client-sync-failure>
          <p className={css.statusWithDot} role="alert">
            <StateDot state="error" />{t('clientSyncFailed')}
          </p>
          <ul>{clientSync.failures.map(failure => <li key={failure.id}>{failure.id}: {failure.message}</li>)}</ul>
          <button type="button" disabled={clientSync.syncing} onClick={retryClient}>{t('clientSyncRetry')}</button>
        </div>
      )}
      {state.status === 'loading' ? (
        <div className={css.cards} role="status">
          <span className={css.visuallyHidden}>{t('loading')}</span>
          {SKELETON_CARDS.map(slot => (
            <div key={slot} className={css.skeletonCard} aria-hidden="true">
              <span className={css.skeletonBar} />
              <span className={css.skeletonBar} />
            </div>
          ))}
        </div>
      ) : null}
      {state.status === 'error' ? (
        <div className={css.failure}>
          <p className={css.statusWithDot} role="alert">
            <StateDot state="error" />{t('error')}
          </p>
          <button type="button" onClick={retry}>{t('retry')}</button>
        </div>
      ) : null}
      {snapshot !== undefined ? (
        <div className={css.catalog}>
          {entries.length === 0 && presets.length === 0 ? <EmptyState title={t('empty')} /> : (
            <>
              <label className={css.search}>
                <IconSearchOutlineRegular aria-hidden="true" />
                <span className={css.visuallyHidden}>{t('search')}</span>
                <input
                  type="search"
                  value={query}
                  placeholder={t('search')}
                  aria-label={t('search')}
                  onChange={(event) => { setQuery(event.currentTarget.value) }}
                />
              </label>
              <div className={css.filters}>
                <div className={css.chips} role="group" aria-label={t('stateFilter')}>
                  {STATE_FILTERS.map(filter => (
                    <Pill
                      key={filter}
                      active={stateFilter === filter}
                      aria-pressed={stateFilter === filter}
                      onClick={() => { setStateFilter(filter) }}
                    >
                      {t(STATE_FILTER_KEYS[filter])}
                    </Pill>
                  ))}
                </div>
                <div className={css.chips} role="group" aria-label={t('categoryFilter')}>
                  {(['all', ...categories] as const).map(category => (
                    <Pill
                      key={category}
                      active={categoryFilter === category}
                      aria-pressed={categoryFilter === category}
                      onClick={() => { setCategoryFilter(category) }}
                    >
                      {t(category === 'all' ? 'filterAllCategories' : CATEGORY_KEYS[category])}
                    </Pill>
                  ))}
                </div>
              </div>
            </>
          )}
          {nothingMatches ? <EmptyState title={t('emptySearch')} /> : null}

          {selected !== undefined ? (
            <section className={css.group} data-plugin-scope="preset" data-preset-id={selected.id}>
              <div className={css.groupTitleRow}>
                <button
                  type="button"
                  className={css.groupToggle}
                  aria-expanded={presetEffectiveOpen}
                  aria-controls={`${sectionId}-preset`}
                  onClick={() => { setPresetOpen(!presetEffectiveOpen) }}
                >
                  <IconChevronDownOutlineRegular className={css.chevron} size={12} aria-hidden="true" />
                  <span className={css.groupTitle}>{t('presetTitle')}</span>
                </button>
                <div className={css.headerEnd}>
                  <Menu
                    open={switcherOpen}
                    onClose={() => { setSwitcherOpen(false) }}
                    items={presets.map(preset => ({ id: preset.id, label: presetLabel(preset, t, presetName) }))}
                    selectedId={selected.id}
                    onSelect={(id) => {
                      setSwitcherOpen(false)
                      setChosenPreset(id)
                    }}
                    align="end"
                    portal
                    anchor={(
                      <button
                        type="button"
                        className={css.switcher}
                        aria-haspopup="menu"
                        aria-expanded={switcherOpen}
                        aria-label={t('switcherLabel')}
                        onClick={() => { setSwitcherOpen(value => !value) }}
                      >
                        <span className={css.switcherLabel}>{presetLabel(selected, t, presetName)}</span>
                        <IconChevronDownOutlineRegular className={css.chevron} aria-hidden="true" />
                      </button>
                    )}
                  />
                </div>
              </div>
              <p className={css.groupSub}>
                <span>{t('presetSubtitle')}</span>
                <span data-preset-plugin-count={selectedRows.length}>
                  {`${String(selectedRows.length)} ${t('countUnit')}`}
                </span>
              </p>
              {presetEffectiveOpen ? (
                <div id={`${sectionId}-preset`} className={css.groupBody}>
                  {selected.broken !== undefined ? (
                    <p className={css.brokenNote} role="alert">{selected.broken}</p>
                  ) : null}
                  {byCategory(selectedRows).map(([category, rows]) => categoryBlock(
                    category,
                    rows.map(({ row, index }) => presetRowCard(selected, row, index)),
                  ))}
                  {otherMatchCount > 0 ? (
                    <p className={css.hint}>
                      {t('matchesInOtherPresets', { count: String(otherMatchCount) })}
                      {otherPresetMatches.map(preset => (
                        <button
                          key={preset.id}
                          type="button"
                          className={css.jumpLink}
                          onClick={() => { setChosenPreset(preset.id) }}
                        >
                          {presetName(preset)}
                        </button>
                      ))}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {entries.length > 0 ? (
            <section className={css.group} data-plugin-scope="global">
              <div className={css.groupTitleRow}>
                <button
                  type="button"
                  className={css.groupToggle}
                  aria-expanded={globalEffectiveOpen}
                  aria-controls={`${sectionId}-global`}
                  onClick={() => { setGlobalOpen(!globalEffectiveOpen) }}
                >
                  <IconChevronDownOutlineRegular className={css.chevron} size={12} aria-hidden="true" />
                  <span className={css.groupTitle}>{t('globalTitle')}</span>
                </button>
              </div>
              <p className={css.groupSub}>
                <span>{t('globalSubtitle')}</span>
                <span data-plugin-count={globalCount}>{`${String(globalCount)} ${t('countUnit')}`}</span>
                {failedCount > 0 ? (
                  <span className={css.failedCount}>{failedCount} {t('failedCountLabel')}</span>
                ) : null}
              </p>
              {globalEffectiveOpen && globalCount > 0 ? (
                <div className={css.groupBody} id={`${sectionId}-global`}>
                  {byCategory(globalRows).map(([category, rows]) => categoryBlock(
                    category,
                    rows.map(({ row }) => globalRowCard(row)),
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
