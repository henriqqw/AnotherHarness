/**
 * The ordered route list a combo and the fallback chain share: each entry with
 * its health dot, reasoning effort, catalog issue, and Up/Down/Remove buttons,
 * reorderable by dragging as well, then a searchable picker of every model the
 * catalog lists outside the virtual `combo` route. The list owns no state of
 * its own beyond the picker's: every change hands the complete next list to
 * the owner.
 */
import { useId, useState } from 'react'
import { Button, Input } from '@squidharness/squid-client-ui-primitives'
import type { ModelCatalog } from '@squidharness/squid-api-session-controller/types'
import type { PropsLocale } from '@squidharness/squid-client-ui-slots'
import type { ProviderHealthDot } from '@squidharness/squid-client-ui-settings-models/client'
import type { FallbackRoute } from '@squidharness/squid-llm-fallback/types'
import { chainEntryIssue } from './fallback-chain.ts'
import css from './RouteList.module.css'

type Translate = PropsLocale<'llmLimits'>['t']

/** Props of {@link RouteList}. */
export interface RouteListProps {
  /** The routes, in order. */
  entries: readonly FallbackRoute[]
  /** Receive the complete next list. */
  onChange: (next: FallbackRoute[]) => void
  /** The Host model catalog, or null before it loads; entries stay unchecked until then. */
  catalog: ModelCatalog | null
  /** Latest health fact per provider route, from the Models page. */
  health: Readonly<Record<string, ProviderHealthDot>> | undefined
  /** Whether every control refuses input. */
  disabled: boolean
  /** Accessible name of the ordered list. */
  label: string
  /** Text shown while the list is empty. */
  empty: string
  t: Translate
}

/** The dot tone of one health fact. */
export function healthTone(dot: ProviderHealthDot): 'good' | 'warn' | 'bad' | 'neutral' | 'checking' {
  switch (dot) {
    case 'ok': return 'good'
    case 'rate-limited': return 'warn'
    case 'unverifiable': return 'neutral'
    case 'checking': return 'checking'
    default: return 'bad'
  }
}

function sameRoute(left: FallbackRoute, right: FallbackRoute): boolean {
  return left.provider === right.provider && left.model === right.model
}

/**
 * The list with one entry moved to another index.
 * @param entries - the list.
 * @param from - the moved entry's index.
 * @param to - its new index.
 * @returns a new list.
 */
export function movedRoute(entries: readonly FallbackRoute[], from: number, to: number): FallbackRoute[] {
  const next = [...entries]
  const [entry] = next.splice(from, 1)
  next.splice(to, 0, entry as FallbackRoute)
  return next
}

/** The entry with its effort replaced; an empty choice sends the model's default. */
function withEffort(entry: FallbackRoute, effort: string): FallbackRoute {
  const { reasoningEffort: _dropped, ...route } = entry
  return effort === '' ? route : { ...route, reasoningEffort: effort as FallbackRoute['reasoningEffort'] & string }
}

/** Effort choices for one entry: the model's own, plus the saved one when the model does not offer it. */
function effortOptions(entry: FallbackRoute, catalog: ModelCatalog | null): string[] {
  const offered = catalog?.groups.find(group => group.id === entry.provider)?.models
    .find(model => model.id === entry.model)?.reasoning?.efforts.map(effort => effort.id) ?? []
  const saved = entry.reasoningEffort
  return saved === undefined || offered.includes(saved) ? offered : [...offered, saved]
}

/** The catalog's names for a route, falling back to its ids. */
function routeLabel(entry: FallbackRoute, catalog: ModelCatalog | null): string {
  const group = catalog?.groups.find(candidate => candidate.id === entry.provider)
  const model = group?.models.find(candidate => candidate.id === entry.model)
  return group === undefined || model === undefined
    ? `${entry.provider}/${entry.model}`
    : `${group.name} · ${model.name}`
}

/** One model the picker offers. */
interface PickerOption {
  readonly route: FallbackRoute
  readonly label: string
  readonly haystack: string
}

/**
 * Every model the picker may add: catalog models outside the virtual combo
 * route, minus the routes already listed.
 * @param catalog - the Host model catalog.
 * @param entries - the routes already listed.
 * @param query - the search text; matched against provider and model ids and names.
 * @returns the options in catalog order.
 */
export function pickerOptions(catalog: ModelCatalog | null, entries: readonly FallbackRoute[], query: string): PickerOption[] {
  const needle = query.trim().toLowerCase()
  return (catalog?.groups ?? [])
    .filter(group => group.id !== 'combo')
    .flatMap(group => group.models.map((model): PickerOption => ({
      route: { provider: group.id, model: model.id },
      label: `${group.name} · ${model.name}`,
      haystack: `${group.id} ${group.name} ${model.id} ${model.name}`.toLowerCase(),
    })))
    .filter(option => !entries.some(entry => sameRoute(entry, option.route)))
    .filter(option => needle === '' || option.haystack.includes(needle))
}

function EntryRow({ entry, index, props, dragging, setDragging }: {
  entry: FallbackRoute
  index: number
  props: RouteListProps
  dragging: number | undefined
  setDragging: (index: number | undefined) => void
}) {
  const { entries, catalog, disabled, onChange, t } = props
  const issue = catalog === null ? undefined : chainEntryIssue(entry, catalog)
  const efforts = effortOptions(entry, catalog)
  const label = routeLabel(entry, catalog)
  const dot = props.health?.[entry.provider]
  return (
    <li
      className={css['entry']}
      data-issue={issue}
      data-dragging={dragging === index ? 'true' : undefined}
      draggable={!disabled}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move'
        setDragging(index)
      }}
      onDragOver={(event) => {
        if (dragging !== undefined) event.preventDefault()
      }}
      onDrop={(event) => {
        event.preventDefault()
        if (dragging !== undefined && dragging !== index) onChange(movedRoute(entries, dragging, index))
        setDragging(undefined)
      }}
      onDragEnd={() => { setDragging(undefined) }}
    >
      <span className={css['handle']} aria-hidden="true">⋮⋮</span>
      {dot === undefined
        ? null
        : <span className={css['dot']} data-tone={healthTone(dot)} role="img" aria-label={t(`health.${dot}` as const)} />}
      <span className={css['route']}>{label}</span>
      {efforts.length > 0
        ? (
          <select
            className={css['select']}
            aria-label={t('fallback.effortLabel', { route: label })}
            disabled={disabled}
            value={entry.reasoningEffort ?? ''}
            onChange={(event) => {
              const effort = event.target.value
              onChange(entries.map((candidate, at) => at === index ? withEffort(candidate, effort) : candidate))
            }}
          >
            <option value="">{t('fallback.effortDefault')}</option>
            {efforts.map(effort => <option key={effort} value={effort}>{effort}</option>)}
          </select>
        )
        : null}
      <Button
        size="sm"
        disabled={disabled || index === 0}
        aria-label={t('fallback.moveUp', { route: label })}
        onClick={() => { onChange(movedRoute(entries, index, index - 1)) }}
      >
        {t('fallback.up')}
      </Button>
      <Button
        size="sm"
        disabled={disabled || index === entries.length - 1}
        aria-label={t('fallback.moveDown', { route: label })}
        onClick={() => { onChange(movedRoute(entries, index, index + 1)) }}
      >
        {t('fallback.down')}
      </Button>
      <Button
        size="sm"
        disabled={disabled}
        aria-label={t('fallback.removeEntry', { route: label })}
        onClick={() => { onChange(entries.filter((_entry, at) => at !== index)) }}
      >
        {t('fallback.remove')}
      </Button>
      {issue === undefined ? null : <span className={css['issue']} role="note">{t(`fallback.issue.${issue}` as const)}</span>}
    </li>
  )
}

function Picker({ props }: { props: RouteListProps }) {
  const id = useId()
  const { entries, catalog, disabled, onChange, t } = props
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState('')
  const options = pickerOptions(catalog, entries, query)
  const keyOf = (route: FallbackRoute): string => JSON.stringify([route.provider, route.model])
  const chosen = options.find(option => keyOf(option.route) === picked) ?? options[0]
  return (
    <div className={css['add']}>
      <Input
        type="search"
        aria-label={t('route.search')}
        placeholder={t('route.search')}
        value={query}
        disabled={disabled}
        onChange={(event) => { setQuery(event.target.value) }}
      />
      <label className={css['field']} htmlFor={`${id}-model`}>{t('fallback.model')}</label>
      <select
        id={`${id}-model`}
        className={css['select']}
        value={chosen === undefined ? '' : keyOf(chosen.route)}
        disabled={disabled || options.length === 0}
        onChange={(event) => { setPicked(event.target.value) }}
      >
        {options.map(option => <option key={keyOf(option.route)} value={keyOf(option.route)}>{option.label}</option>)}
      </select>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || chosen === undefined}
        onClick={() => {
          /* v8 ignore next -- the button is disabled while nothing is chosen */
          if (chosen === undefined) return
          onChange([...entries, chosen.route])
          setPicked('')
        }}
      >
        {t('fallback.add')}
      </Button>
      {catalog !== null && options.length === 0
        ? <span className={css['hint']}>{t(query.trim() === '' ? 'route.noneLeft' : 'route.noMatch')}</span>
        : null}
    </div>
  )
}

/**
 * Render an ordered route list with its picker.
 * @param props - the routes, the catalog, health facts, and the change handler.
 * @returns the list.
 */
export function RouteList(props: RouteListProps) {
  const [dragging, setDragging] = useState<number | undefined>(undefined)
  return (
    <div className={css['list']}>
      {props.entries.length === 0
        ? <div className={css['hint']}>{props.empty}</div>
        : (
          <ol className={css['entries']} aria-label={props.label}>
            {props.entries.map((entry, index) => (
              <EntryRow
                key={`${entry.provider}\u0000${entry.model}`}
                entry={entry}
                index={index}
                props={props}
                dragging={dragging}
                setDragging={setDragging}
              />
            ))}
          </ol>
        )}
      <Picker props={props} />
    </div>
  )
}
