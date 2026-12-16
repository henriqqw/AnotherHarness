/** Models page card editing the ordered fallback chain of `llm-fallback`. */
import { useId, useState } from 'react'
import { Button } from '@squidharness/squid-client-ui-primitives'
import type { ModelCatalog } from '@squidharness/squid-api-session-controller/types'
import type { ObservableSnapshot } from '@squidharness/squid-client-store'
import type { ConfigFormSnapshot } from '@squidharness/squid-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { FallbackRoute } from '@squidharness/squid-llm-fallback/types'
import { chainEntryIssue, type FallbackConfig } from './fallback-chain.ts'
import type { FieldMutation } from './field-preference.ts'
import css from './ChainEditor.module.css'

/** Accepted chain, the model catalog, mutation state, and the writer supplied by the plugin. */
export interface ChainEditorInjected {
  hooks: {
    fallback: ObservableSnapshot<ConfigFormSnapshot<FallbackConfig>>
    catalog: ObservableSnapshot<ModelCatalog | null>
    mutation: ObservableSnapshot<FieldMutation>
  }
  setChain(chain: readonly FallbackRoute[]): Promise<void>
}

type Face = InjectFace<ChainEditorInjected> & PropsLocale<'llmLimits'>
type Translate = Face['t']

const NO_CHAIN: readonly FallbackRoute[] = []

function routeLabel(route: FallbackRoute): string {
  return `${route.provider}/${route.model}`
}

function sameRoute(left: FallbackRoute, right: FallbackRoute): boolean {
  return left.provider === right.provider && left.model === right.model
}

/** The chain with one entry moved by `offset` places. */
function moved(chain: readonly FallbackRoute[], index: number, offset: number): FallbackRoute[] {
  const next = [...chain]
  const [entry] = next.splice(index, 1)
  next.splice(index + offset, 0, entry as FallbackRoute)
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

function EntryRow({ entry, index, count, catalog, disabled, write, t }: {
  entry: FallbackRoute
  index: number
  count: number
  catalog: ModelCatalog | null
  disabled: boolean
  write: (update: (chain: FallbackRoute[]) => FallbackRoute[]) => void
  t: Translate
}) {
  const issue = catalog === null ? undefined : chainEntryIssue(entry, catalog)
  const efforts = effortOptions(entry, catalog)
  const label = routeLabel(entry)
  return <li className={css.entry} data-issue={issue}>
    <span className={css.route}>{label}</span>
    {efforts.length > 0 ? (
      <select className={css.select} aria-label={t('fallback.effortLabel', { route: label })} disabled={disabled}
        value={entry.reasoningEffort ?? ''}
        onChange={(event) => {
          const effort = event.target.value
          write(chain => chain.map((candidate, at) => at === index ? withEffort(candidate, effort) : candidate))
        }}>
        <option value="">{t('fallback.effortDefault')}</option>
        {efforts.map(effort => <option key={effort} value={effort}>{effort}</option>)}
      </select>
    ) : null}
    <Button size="sm" disabled={disabled || index === 0} aria-label={t('fallback.moveUp', { route: label })}
      onClick={() => { write(chain => moved(chain, index, -1)) }}>{t('fallback.up')}</Button>
    <Button size="sm" disabled={disabled || index === count - 1} aria-label={t('fallback.moveDown', { route: label })}
      onClick={() => { write(chain => moved(chain, index, 1)) }}>{t('fallback.down')}</Button>
    <Button size="sm" disabled={disabled} aria-label={t('fallback.removeEntry', { route: label })}
      onClick={() => { write(chain => chain.filter((_entry, at) => at !== index)) }}>{t('fallback.remove')}</Button>
    {issue === undefined ? null : <span className={css.issue} role="note">{t(`fallback.issue.${issue}` as const)}</span>}
  </li>
}

function AddRow({ chain, catalog, disabled, write, t }: {
  chain: readonly FallbackRoute[]
  catalog: ModelCatalog | null
  disabled: boolean
  write: (update: (chain: FallbackRoute[]) => FallbackRoute[]) => void
  t: Translate
}) {
  const id = useId()
  // A chain entry never names a combo, so the virtual route is not offered.
  const groups = (catalog?.groups ?? []).filter(group => group.id !== 'combo')
  const [picked, setPicked] = useState<{ provider: string; model: string } | undefined>(undefined)
  const provider = picked?.provider ?? groups[0]?.id ?? ''
  const models = groups.find(group => group.id === provider)?.models ?? []
  const model = picked !== undefined && models.some(candidate => candidate.id === picked.model)
    ? picked.model
    : models[0]?.id ?? ''
  const route = { provider, model }
  const addable = model !== '' && !chain.some(entry => sameRoute(entry, route))
  return <div className={css.add}>
    <label className={css.field} htmlFor={`${id}-provider`}>{t('fallback.provider')}</label>
    <select id={`${id}-provider`} className={css.select} value={provider} disabled={disabled || groups.length === 0}
      onChange={(event) => { setPicked({ provider: event.target.value, model: '' }) }}>
      {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
    </select>
    <label className={css.field} htmlFor={`${id}-model`}>{t('fallback.model')}</label>
    <select id={`${id}-model`} className={css.select} value={model} disabled={disabled || models.length === 0}
      onChange={(event) => { setPicked({ provider, model: event.target.value }) }}>
      {models.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
    </select>
    <Button size="sm" variant="outline" disabled={disabled || !addable}
      onClick={() => { write(current => [...current, route]) }}>{t('fallback.add')}</Button>
  </div>
}

/**
 * Render the accepted fallback chain with its catalog checks and editing controls.
 * @param props - settings hooks, writer, and localized copy.
 * @returns the card under the provider rows.
 */
export function ChainEditor({ useFallback, useCatalog, useMutation, setChain, t }: PropsRuntime<'settings.models.footer'> & Face) {
  const id = useId()
  const fallback = useFallback(value => value)
  const catalog = useCatalog(value => value)
  const mutation = useMutation(value => value)
  const chain = fallback.value?.chain ?? NO_CHAIN
  const disabled = fallback.status !== 'ready' || !fallback.writable || mutation.busy
  const write = (update: (current: FallbackRoute[]) => FallbackRoute[]): void => { void setChain(update([...chain])) }
  return <section className={css.card} aria-labelledby={`${id}-title`}>
    <div className={css.title} id={`${id}-title`}>{t('fallback.title')}</div>
    <div className={css.description}>{t('fallback.description')}</div>
    {chain.length === 0
      ? <div className={css.hint}>{t('fallback.empty')}</div>
      : <ol className={css.entries} aria-label={t('fallback.listLabel')}>
        {chain.map((entry, index) => (
          <EntryRow key={`${entry.provider}\u0000${entry.model}`} entry={entry} index={index} count={chain.length}
            catalog={catalog} disabled={disabled} write={write} t={t} />
        ))}
      </ol>}
    <AddRow chain={chain} catalog={catalog} disabled={disabled} write={write} t={t} />
    {mutation.failed ? <div className={css.error} role="alert">{t('fallback.saveFailed')}</div> : null}
  </section>
}
