import { memo } from 'react'
import type { FallbackRoute } from '@squidharness/squid-llm-fallback/types'
import type { ModelComboEvent, ModelFallbackEvent, ModelRouteEvent } from '../contract/chat-nodes.ts'
import type { ChatNodeViewProps, ChatViewSlotProps } from '../contract/slots.ts'
import css from './MessageItem.module.css'

type Translate = ChatViewSlotProps['t']

function routeLabel(route: FallbackRoute): string {
  return `${route.provider}/${route.model}`
}

function clockTime(epochMs: number, t: Translate): string {
  return new Intl.DateTimeFormat(t('message.fallback.timeLocale'), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(epochMs)
}

/** Why the failed route was left, naming when it is tried again. */
function switchReason(
  event: { readonly from: FallbackRoute; readonly failure?: ModelFallbackEvent['failure']; readonly cooldownUntil?: number },
  t: Translate,
): string {
  const model = routeLabel(event.from)
  const code = event.failure?.code ?? ''
  const kind = code === 'RATE_LIMIT' ? 'rateLimit' : code === 'QUOTA' || code === 'ACCOUNT_QUOTA' ? 'quota' : 'other'
  if (event.cooldownUntil === undefined) return t(`message.fallback.reason.${kind}`, { model, code })
  return t(`message.fallback.reason.${kind}.until`, { model, code, time: clockTime(event.cooldownUntil, t) })
}

function comboSummary(event: ModelComboEvent, t: Translate): string {
  const combo = event.comboId
  const { from, to } = event
  if (event.phase === 'exhausted' || to === undefined) {
    return from === undefined
      ? t('message.combo.exhausted', { combo })
      : t('message.combo.exhausted.reason', { combo, reason: switchReason({ ...event, from }, t) })
  }
  // A shown `routed` event always names the entry it left.
  const left = from ?? to
  if (event.phase === 'routed') return t('message.combo.routed', { combo, from: routeLabel(left), to: routeLabel(to) })
  return t('message.combo.switched', {
    combo,
    from: routeLabel(left),
    to: routeLabel(to),
    reason: switchReason({ ...event, from: left }, t),
  })
}

function summary(event: ModelRouteEvent, t: Translate): string {
  if ('comboId' in event) return comboSummary(event, t)
  return fallbackSummary(event, t)
}

function fallbackSummary(event: ModelFallbackEvent, t: Translate): string {
  if (event.phase === 'restored') return t('message.fallback.restored', { primary: routeLabel(event.primary) })
  if (event.phase === 'exhausted' || event.to === undefined) {
    return t('message.fallback.exhausted', { reason: switchReason(event, t) })
  }
  return t('message.fallback.switched', {
    from: routeLabel(event.from),
    to: routeLabel(event.to),
    reason: switchReason(event, t),
  })
}

/** Correlated model-fallback keyed Chat renderer: one row per episode or combo and step. */
export const ModelFallbackNodeView = memo(function ModelFallbackNodeView({ node, t }: ChatNodeViewProps<'model-fallback'>) {
  const { current, events } = node.data
  const decisions = events.filter(event => event.phase !== 'restored')
  return (
    <details className={css.retryRow} data-fallback-phase={current.phase}>
      <summary className={css.retrySummary}>
        <span className={css.retryText} role="status">{summary(current, t)}</span>
      </summary>
      <div className={css.retryDetails}>
        {decisions.map(event => (
          <div key={event.seq}>
            {event.failure !== undefined && event.from !== undefined && (
              <div>
                <span className={css.retryDetailLabel}>{t('message.fallback.failure', { model: routeLabel(event.from) })}</span>
                {t('message.fallback.failureDetail', { code: event.failure.code, message: event.failure.message })}
              </div>
            )}
            {event.skipped.map(skip => (
              <div key={`${skip.route.provider}\u0000${skip.route.model}`}>
                <span className={css.retryDetailLabel}>{t('message.fallback.skipped', { model: routeLabel(skip.route) })}</span>
                {t(`message.fallback.skip.${skip.reason}`)}
              </div>
            ))}
          </div>
        ))}
        {decisions.length === 0 && <div>{t('message.fallback.restoredDetail')}</div>}
      </div>
    </details>
  )
})
