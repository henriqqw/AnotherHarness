/** The Usage settings page: totals, the daily heatmap, streaks, efficiency, and the model table for a chosen period. */

import { useEffect, useId, type CSSProperties, type ReactNode } from 'react'
import {
  Button, compactTokenCount, EmptyState, SegmentedControl, SettingsCard, SettingsPage, SettingsSection,
  tokenDigitGroups, tokensPerSecondText, Tooltip,
} from '@squidharness/squid-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, TranslateNS } from '@squidharness/squid-client-ui-slots'
import type {
  UsageHeatmapDay, UsageHeatmapLevel, UsageModelRow, UsagePeriod, UsageSummary, UsageTotals,
} from '@squidharness/squid-session-usage/client'
import type {} from '@squidharness/squid-client-ui-settings/client'
import { usageEfficiency, type UsageEfficiency, type UsageSectionFace } from './usage-controller.ts'
import type { UsageSettingsLocaleKey } from './locales.ts'
import css from './UsageSection.module.css'

/** Props the renderer binds for the Usage section. */
export type UsageSectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'settings.usage'>
  & InjectFace<UsageSectionFace>

type T = TranslateNS<'settings.usage'>

const DAYS_PER_WEEK = 7

/** The period control's segments, in display order. */
const PERIODS: readonly UsagePeriod[] = ['7d', '30d', '84d', 'all']

const PERIOD_KEYS = { '7d': 'period7d', '30d': 'period30d', '84d': 'period84d', all: 'periodAll' } as const satisfies Record<UsagePeriod, UsageSettingsLocaleKey>

const PERIOD_TOTAL_KEYS = {
  '7d': 'periodTotal7d', '30d': 'periodTotal30d', '84d': 'periodTotal84d', all: 'periodTotalAll',
} as const satisfies Record<UsagePeriod, UsageSettingsLocaleKey>

/** Short month names by month number minus one. */
const MONTH_KEYS = [
  'month1', 'month2', 'month3', 'month4', 'month5', 'month6',
  'month7', 'month8', 'month9', 'month10', 'month11', 'month12',
] as const satisfies readonly UsageSettingsLocaleKey[]

/** The five heatmap levels the legend shows, least first. */
const LEVELS: readonly UsageHeatmapLevel[] = [0, 1, 2, 3, 4]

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

function Totals({ t, today, week, period, periodTotals }: {
  t: T
  today: UsageTotals
  week: UsageTotals
  period: UsagePeriod
  periodTotals: UsageTotals
}) {
  return (
    <dl className={css.tiles}>
      <Tile label={t('today')} value={<TokenValue t={t} value={today.totalTokens} />} detail={counted(t, 'requests', today.requests)} />
      <Tile label={t('week')} value={<TokenValue t={t} value={week.totalTokens} />} detail={counted(t, 'requests', week.requests)} />
      <Tile label={t(PERIOD_TOTAL_KEYS[period])} value={<TokenValue t={t} value={periodTotals.totalTokens} />} detail={counted(t, 'requests', periodTotals.requests)} />
    </dl>
  )
}

/**
 * Month labels over the week columns: a column is labelled when its first day
 * starts a new month, and the first column only when the next label is at
 * least three columns away, so two labels never overlap.
 * @param t - the section's translator.
 * @param weeks - the heatmap's week columns, oldest first.
 * @returns one label or empty string per column.
 */
export function monthLabels(t: T, weeks: readonly (readonly UsageHeatmapDay[])[]): string[] {
  const months = weeks.map(week => Number((week[0] as UsageHeatmapDay).date.slice(5, 7)))
  const labels = months.map((month, index) => index > 0 && month !== months[index - 1] ? t(MONTH_KEYS[month - 1] as UsageSettingsLocaleKey) : '')
  const next = labels.findIndex(label => label !== '')
  if (next === -1 || next >= 3) labels[0] = t(MONTH_KEYS[(months[0] as number) - 1] as UsageSettingsLocaleKey)
  return labels
}

function weekKey(week: readonly UsageHeatmapDay[]): string {
  return week.map(day => day.date).join()
}

function Heatmap({ t, days }: { t: T; days: readonly UsageHeatmapDay[] }) {
  const weeks: UsageHeatmapDay[][] = []
  for (let start = 0; start < days.length; start += DAYS_PER_WEEK) weeks.push(days.slice(start, start + DAYS_PER_WEEK))
  const columns = { '--usage-weeks': String(weeks.length) } as CSSProperties
  return (
    <SettingsCard anchor="activity" title={t('heatmap', { days: days.length })}>
      <div className={css.heatmapFrame} style={columns}>
        <div className={css.months} aria-hidden="true">
          {monthLabels(t, weeks).map((label, index) => (
            <span key={weekKey(weeks[index] as UsageHeatmapDay[])} className={css.month}>{label}</span>
          ))}
        </div>
        <ol className={css.heatmap} aria-label={t('heatmap', { days: days.length })}>
          {weeks.map(week => (
            <li key={weekKey(week)} className={css.week}>
              <ol className={css.weekDays}>
                {week.map((day) => {
                  const name = day.level === 0
                    ? t('heatmapIdle', { date: day.date })
                    : t('heatmapCell', { date: day.date, tokens: tokens(t, day.totalTokens) })
                  return (
                    <Tooltip key={day.date} label={name} side="top" portal>
                      <li className={css.day} data-level={day.level} aria-label={name} />
                    </Tooltip>
                  )
                })}
              </ol>
            </li>
          ))}
        </ol>
      </div>
      <div className={css.legend} role="img" aria-label={t('legendLabel')}>
        <span aria-hidden="true">{t('legendLess')}</span>
        {LEVELS.map(level => <span key={level} className={css.swatch} data-level={level} aria-hidden="true" />)}
        <span aria-hidden="true">{t('legendMore')}</span>
      </div>
    </SettingsCard>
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
    <SettingsSection title={t('efficiency')}>
      <dl className={css.tiles}>
        <Tile label={<Formula label={t('cacheHit')} formula={t('cacheHitFormula')} />} value={cacheHit} />
        <Tile label={<Formula label={t('outputSpeed')} formula={t('outputSpeedFormula')} />} value={speed} />
        <Tile label={<Formula label={t('ttft')} formula={t('ttftFormula')} />} value={ttft} />
      </dl>
    </SettingsSection>
  )
}

function rowKey(row: UsageModelRow): string {
  return JSON.stringify([row.kind, row.provider ?? null, row.model ?? null])
}

/**
 * A provider's monogram: the first letter or digit of its route, drawn by CSS
 * so it adds no text to the row's name. It is bundled markup and loads nothing.
 * @param props.provider - the provider route.
 * @returns the glyph.
 */
function ProviderMonogram({ provider }: { provider: string }) {
  const letter = /[a-z0-9]/i.exec(provider)?.[0]?.toUpperCase() ?? '?'
  return <span className={css.glyph} data-monogram={letter} aria-hidden="true" />
}

/** The model cell: the provider's glyph, then the route, linked to the provider's card while the provider is configured. */
function ModelName({ t, row, linked, openProvider }: {
  t: T
  row: UsageModelRow
  linked: boolean
  openProvider: (provider: string) => void
}) {
  if (row.provider === undefined || row.model === undefined) return <>{t('unknownModel')}</>
  const { provider } = row
  const name = `${provider} / ${row.model}`
  return (
    <span className={css.modelCell}>
      <ProviderMonogram provider={provider} />
      {linked
        ? (
          <Tooltip label={t('openProvider', { provider })} side="top">
            <button type="button" className={css.modelLink} onClick={() => { openProvider(provider) }}>{name}</button>
          </Tooltip>
        )
        : name}
    </span>
  )
}

function Models({ t, rows, providers, openProvider }: {
  t: T
  rows: readonly UsageModelRow[]
  providers: ReadonlySet<string>
  openProvider: (provider: string) => void
}) {
  const dash = t('notMeasured')
  return (
    <SettingsSection title={t('models')}>
      {rows.length === 0
        ? <EmptyState title={t('noUsage')} />
        : (
          <SettingsCard anchor="models">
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
                    const linked = row.provider !== undefined && providers.has(row.provider)
                    return (
                      <tr key={rowKey(row)}>
                        <th scope="row" className={css.modelName}>
                          <ModelName t={t} row={row} linked={linked} openProvider={openProvider} />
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
          </SettingsCard>
        )}
    </SettingsSection>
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
 * Render the Usage page; it asks for a fresh summary each time it opens. The
 * period control at the top right switches the period totals, efficiency,
 * and model table; it changes what is shown and writes no setting.
 * @param props - locale copy, the section snapshot, and its actions.
 * @returns the page.
 */
export function UsageSection(props: UsageSectionProps) {
  const { t, load, setPeriod, openProvider } = props
  const state = props.useUsageSection(snapshot => snapshot)
  const periodId = useId()
  useEffect(() => { load() }, [load])
  const { summary, period } = state
  return (
    <SettingsPage
      title={t('nav')}
      description={t('intro')}
      action={(
        <SegmentedControl
          id={periodId}
          label={t('periodLabel')}
          value={period}
          options={PERIODS.map(value => ({ value, label: t(PERIOD_KEYS[value]) }))}
          onChange={setPeriod}
        />
      )}
    >
      {state.failed
        ? <p className={css.error} role="alert">{t('loadFailed')} <Button size="sm" variant="outline" onClick={load}>{t('retry')}</Button></p>
        : null}
      {summary === null
        ? (state.failed ? null : <p className={css.notice} role="status">{t('loading')}</p>)
        : <>
          <IndexNotices t={t} summary={summary} />
          <SettingsSection title={t('overview')}>
            <Totals t={t} today={summary.today} week={summary.week} period={period} periodTotals={summary.periodTotals} />
            <Streaks t={t} current={summary.streak.current} best={summary.streak.best} />
          </SettingsSection>
          <SettingsSection title={t('activity')}>
            <Heatmap t={t} days={summary.heatmap} />
          </SettingsSection>
          <div role="tabpanel" id={`${periodId}-${period}-panel`} aria-labelledby={`${periodId}-${period}`} className={css.periodPanel}>
            <Efficiency t={t} totals={summary.periodTotals} />
            <Models t={t} rows={summary.models} providers={state.providers} openProvider={openProvider} />
          </div>
        </>}
    </SettingsPage>
  )
}
