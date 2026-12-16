/** The Usage settings section: totals, the daily heatmap, streaks, efficiency, and the model table. */

import { useEffect, type ReactNode } from 'react'
import { compactTokenCount, tokenDigitGroups, tokensPerSecondText, Tooltip } from '@squidharness/squid-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, TranslateNS } from '@squidharness/squid-client-ui-slots'
import type { UsageHeatmapDay, UsageModelRow, UsageSummary, UsageTotals } from '@squidharness/squid-session-usage/client'
import type {} from '@squidharness/squid-client-ui-settings/client'
import { usageEfficiency, type UsageEfficiency, type UsageSectionFace } from './usage-controller.ts'
import css from './UsageSection.module.css'

/** Props the renderer binds for the Usage section. */
export type UsageSectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'settings.usage'>
  & InjectFace<UsageSectionFace>

type T = TranslateNS<'settings.usage'>

const DAYS_PER_WEEK = 7

/**
 * Compact token text, with the thousand and million words from the shared vocabulary.
 * @param t - the section's translator.
 * @param value - token count.
 * @returns e.g. `950`, `12.3K`, `4.5M`.
 */
function tokens(t: T, value: number): string {
  const count = compactTokenCount(value)
  if (count.unit === 'units') return count.value
  return t(count.unit === 'thousands' ? 'number.thousand' : 'number.million', { value: count.value })
}

/**
 * Exact token text with the dictionary's group separator.
 * @param t - the section's translator.
 * @param value - token count.
 * @returns e.g. `12,345`.
 */
function exactTokens(t: T, value: number): string {
  return tokenDigitGroups(value).join(t('groupSeparator'))
}

const PLURALS = {
  requests: ['requestsOne', 'requestsOther'],
  days: ['daysOne', 'daysOther'],
  indexing: ['indexingOne', 'indexingOther'],
  failed: ['failedOne', 'failedOther'],
} as const

function counted(t: T, noun: keyof typeof PLURALS, count: number): string {
  const [one, other] = PLURALS[noun]
  return t(count === 1 ? one : other, { count })
}

function ttftText(t: T, ms: number): string {
  return ms < 1000
    ? t('msValue', { value: Math.round(ms) })
    : t('secondsValue', { value: (Math.round(ms / 100) / 10).toFixed(1) })
}

/** The three efficiency readings of one scope, each "—" when nothing was measured. */
function efficiencyTexts(t: T, efficiency: UsageEfficiency): [string, string, string] {
  const dash = t('notMeasured')
  return [
    efficiency.cacheHitPercent === null ? dash : t('percentValue', { value: efficiency.cacheHitPercent }),
    efficiency.tokensPerSecond === null ? dash : t('speedValue', { value: tokensPerSecondText(efficiency.tokensPerSecond) }),
    efficiency.ttftMs === null ? dash : ttftText(t, efficiency.ttftMs),
  ]
}

function TokenValue({ t, value }: { t: T; value: number }) {
  return <span title={exactTokens(t, value)}>{tokens(t, value)}</span>
}

function Formula({ label, formula }: { label: string; formula: string }) {
  return (
    <Tooltip label={formula} side="top" maxWidth={280}>
      <span className={css.formula} tabIndex={0}>{label}</span>
    </Tooltip>
  )
}

function Tile({ label, value, detail }: { label: ReactNode; value: ReactNode; detail?: ReactNode }) {
  return (
    <div className={css.tile}>
      <dt className={css.tileLabel}>{label}</dt>
      <dd className={css.tileValue}>{value}</dd>
      {detail === undefined ? null : <dd className={css.tileDetail}>{detail}</dd>}
    </div>
  )
}

function Totals({ t, today, week }: { t: T; today: UsageTotals; week: UsageTotals }) {
  return (
    <dl className={css.tiles}>
      <Tile label={t('today')} value={<TokenValue t={t} value={today.totalTokens} />} detail={counted(t, 'requests', today.requests)} />
      <Tile label={t('week')} value={<TokenValue t={t} value={week.totalTokens} />} detail={counted(t, 'requests', week.requests)} />
    </dl>
  )
}

function Heatmap({ t, days }: { t: T; days: readonly UsageHeatmapDay[] }) {
  const weeks: UsageHeatmapDay[][] = []
  for (let start = 0; start < days.length; start += DAYS_PER_WEEK) weeks.push(days.slice(start, start + DAYS_PER_WEEK))
  return (
    <section className={css.block}>
      <h3 className={css.blockHead}>{t('heatmap', { days: days.length })}</h3>
      <ol className={css.heatmap} aria-label={t('heatmap', { days: days.length })}>
        {weeks.map(week => (
          <li key={week.map(day => day.date).join()} className={css.week}>
            <ol className={css.weekDays}>
              {week.map((day) => {
                const name = day.level === 0
                  ? t('heatmapIdle', { date: day.date })
                  : t('heatmapCell', { date: day.date, tokens: tokens(t, day.totalTokens) })
                return <li key={day.date} className={css.day} data-level={day.level} aria-label={name} title={name} />
              })}
            </ol>
          </li>
        ))}
      </ol>
    </section>
  )
}

function Streaks({ t, current, best }: { t: T; current: number; best: number }) {
  return (
    <dl className={css.tiles}>
      <Tile label={t('currentStreak')} value={counted(t, 'days', current)} />
      <Tile label={t('bestStreak')} value={counted(t, 'days', best)} />
    </dl>
  )
}

function Efficiency({ t, totals }: { t: T; totals: UsageTotals }) {
  const [cacheHit, speed, ttft] = efficiencyTexts(t, usageEfficiency(totals))
  return (
    <section className={css.block}>
      <h3 className={css.blockHead}>{t('efficiency')}</h3>
      <dl className={css.tiles}>
        <Tile label={<Formula label={t('cacheHit')} formula={t('cacheHitFormula')} />} value={cacheHit} />
        <Tile label={<Formula label={t('outputSpeed')} formula={t('outputSpeedFormula')} />} value={speed} />
        <Tile label={<Formula label={t('ttft')} formula={t('ttftFormula')} />} value={ttft} />
      </dl>
    </section>
  )
}

function modelName(t: T, row: UsageModelRow): string {
  return row.provider === undefined || row.model === undefined ? t('unknownModel') : `${row.provider} / ${row.model}`
}

function rowKey(row: UsageModelRow): string {
  return JSON.stringify([row.kind, row.provider ?? null, row.model ?? null])
}

function Models({ t, rows }: { t: T; rows: readonly UsageModelRow[] }) {
  const dash = t('notMeasured')
  return (
    <section className={css.block}>
      <h3 className={css.blockHead}>{t('models')}</h3>
      <div className={css.tableScroll}>
        <table className={css.table}>
          <thead>
            <tr>
              <th scope="col">{t('model')}</th>
              <th scope="col">{t('requests')}</th>
              <th scope="col">{t('input')}</th>
              <th scope="col">{t('output')}</th>
              <th scope="col">{t('reasoning')}</th>
              <th scope="col">{t('cacheRead')}</th>
              <th scope="col">{t('cacheWrite')}</th>
              <th scope="col">{t('total')}</th>
              <th scope="col"><Formula label={t('cacheHit')} formula={t('cacheHitFormula')} /></th>
              <th scope="col"><Formula label={t('outputSpeed')} formula={t('outputSpeedFormula')} /></th>
              <th scope="col"><Formula label={t('ttft')} formula={t('ttftFormula')} /></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const [cacheHit, speed, ttft] = efficiencyTexts(t, usageEfficiency(row))
              return (
                <tr key={rowKey(row)}>
                  <th scope="row" className={css.modelName}>
                    {modelName(t, row)}
                    {row.kind === 'compaction' ? <>{' '}<span className={css.kindTag}>{t('compaction')}</span></> : null}
                  </th>
                  <td>{exactTokens(t, row.requests)}</td>
                  <td><TokenValue t={t} value={row.inputTokens} /></td>
                  <td><TokenValue t={t} value={row.outputTokens} /></td>
                  <td>{row.reasoningRequests === 0 ? dash : <TokenValue t={t} value={row.reasoningTokens} />}</td>
                  <td><TokenValue t={t} value={row.cacheReadTokens} /></td>
                  <td><TokenValue t={t} value={row.cacheWriteTokens} /></td>
                  <td><TokenValue t={t} value={row.totalTokens} /></td>
                  <td>{cacheHit}</td>
                  <td>{speed}</td>
                  <td>{ttft}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function IndexNotices({ t, summary }: { t: T; summary: UsageSummary }) {
  const { pending, failed } = summary.index
  return (
    <>
      {pending === 0 ? null : <p className={css.notice} role="status">{counted(t, 'indexing', pending)}</p>}
      {failed === 0 ? null : <p className={css.notice} role="note">{counted(t, 'failed', failed)}</p>}
    </>
  )
}

/**
 * Render the Usage section; it asks for a fresh summary each time it opens.
 * @param props - locale copy, the section snapshot, and its load action.
 * @returns the section.
 */
export function UsageSection(props: UsageSectionProps) {
  const { t, load } = props
  const state = props.useUsageSection(snapshot => snapshot)
  useEffect(() => { load() }, [load])
  const summary = state.summary
  return (
    <section className={css.section}>
      <h2 className={css.title}>{t('nav')}</h2>
      <p className={css.intro}>{t('intro')}</p>
      {state.failed
        ? <p className={css.error} role="alert">{t('loadFailed')} <button type="button" className={css.retry} onClick={load}>{t('retry')}</button></p>
        : null}
      {summary === null
        ? (state.failed ? null : <p className={css.notice} role="status">{t('loading')}</p>)
        : <>
          <IndexNotices t={t} summary={summary} />
          <Totals t={t} today={summary.today} week={summary.week} />
          <Heatmap t={t} days={summary.heatmap} />
          <Streaks t={t} current={summary.streak.current} best={summary.streak.best} />
          <Efficiency t={t} totals={summary.allTime} />
          {summary.models.length === 0 ? <p className={css.notice}>{t('noUsage')}</p> : <Models t={t} rows={summary.models} />}
        </>}
    </section>
  )
}
