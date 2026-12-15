/** Composer chip naming the active fallback model and when the primary is tried again. */
import type { PropsLocale, PropsRuntime } from '@anotherharness/ah-client-ui-slots'
import type { FallbackRoute } from '@anotherharness/ah-llm-fallback/types'
import css from './FallbackChip.module.css'

type Face = PropsLocale<'llmLimits'>

function routeLabel(route: FallbackRoute): string {
  return `${route.provider}/${route.model}`
}

/**
 * Render the chip while a fallback serves the Session; nothing otherwise.
 * @param props - the Session projection seat and localized copy.
 * @returns the chip, or nothing without an active fallback.
 */
export function FallbackChip({ useProjection, t }: PropsRuntime<'conversation.composer.dock'> & Face) {
  const view = useProjection('llmFallback')
  const active = view?.active
  const primary = view?.primary
  if (active === undefined || primary === undefined) return null
  const until = view?.primaryCooldownUntil
  const label = until === undefined
    ? t('fallback.chip', { active: routeLabel(active), primary: routeLabel(primary) })
    : t('fallback.chipUntil', {
      active: routeLabel(active),
      primary: routeLabel(primary),
      time: new Intl.DateTimeFormat(t('fallback.timeLocale'), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(until),
    })
  return <span className={css.chip} data-composer-stat="model-fallback" role="status">
    <span className={css.label}>{label}</span>
  </span>
}
