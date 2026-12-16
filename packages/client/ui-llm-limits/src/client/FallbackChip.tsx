/** Composer chip naming the active fallback model, or the serving entry of a model combo, and when the preferred route is tried again. */
import type { ModelCatalog } from '@squidharness/squid-api-session-controller/types'
import type { ObservableSnapshot } from '@squidharness/squid-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { ComboView, FallbackRoute } from '@squidharness/squid-llm-fallback/types'
import css from './FallbackChip.module.css'

/** The model catalog the chip reads combo display names from. */
export interface FallbackChipInjected {
  hooks: {
    catalog: ObservableSnapshot<ModelCatalog | null>
  }
}

type Face = InjectFace<FallbackChipInjected> & PropsLocale<'llmLimits'>
type Translate = Face['t']

function routeLabel(route: FallbackRoute): string {
  return `${route.provider}/${route.model}`
}

function clockTime(epochMs: number, t: Translate): string {
  return new Intl.DateTimeFormat(t('fallback.timeLocale'), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(epochMs)
}

function comboLabel(combo: ComboView & { route: FallbackRoute }, catalog: ModelCatalog | null, t: Translate): string {
  const name = catalog?.groups.find(group => group.id === 'combo')?.models.find(model => model.id === combo.id)?.name ?? combo.id
  const entry = routeLabel(combo.route)
  return combo.returnAt === undefined || combo.returnAt <= Date.now()
    ? t('fallback.combo', { combo: name, entry })
    : t('fallback.comboUntil', { combo: name, entry, time: clockTime(combo.returnAt, t) })
}

/**
 * Render the chip while a fallback or a combo entry serves the Session; nothing otherwise.
 * @param props - the Session projection seat, the model catalog, and localized copy.
 * @returns the chip, or nothing without an active fallback or a routed combo.
 */
export function FallbackChip({ useProjection, useCatalog, t }: PropsRuntime<'conversation.composer.dock'> & Face) {
  const view = useProjection('llmFallback')
  const catalog = useCatalog(value => value)
  const active = view?.active
  const primary = view?.primary
  const combo = view?.combo
  let label: string
  if (active !== undefined && primary !== undefined) {
    const until = view?.primaryCooldownUntil
    label = until === undefined
      ? t('fallback.chip', { active: routeLabel(active), primary: routeLabel(primary) })
      : t('fallback.chipUntil', { active: routeLabel(active), primary: routeLabel(primary), time: clockTime(until, t) })
  } else if (combo?.route !== undefined) {
    label = comboLabel({ ...combo, route: combo.route }, catalog, t)
  } else {
    return null
  }
  return <span className={css.chip} data-composer-stat="model-fallback" role="status">
    <span className={css.label}>{label}</span>
  </span>
}
