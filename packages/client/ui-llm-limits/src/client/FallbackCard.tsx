/**
 * The collapsed "Fallback for other models" card under the Models page's
 * providers. Expanded, it edits llm/0002's global chain and its advanced
 * fields; every control writes its field through the `llm-fallback` form at
 * once, so the card has no Save of its own.
 */
import { useId, useState } from 'react'
import { Button, SettingsCard, Switch } from '@anotherharness/ah-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@anotherharness/ah-client-ui-slots'
import { ChainEditor, type ChainEditorInjected } from './ChainEditor.tsx'
import type { FallbackConfig, FallbackOption } from './fallback-chain.ts'
import css from './FallbackCard.module.css'

/** The chain editor's hooks and writer, plus the writer of one advanced field. */
export interface FallbackCardInjected extends ChainEditorInjected {
  setOption<F extends FallbackOption>(field: F, value: NonNullable<FallbackConfig[F]>): Promise<void>
}

type Face = InjectFace<FallbackCardInjected> & PropsLocale<'llmLimits'>
type Translate = Face['t']

/** Defaults llm-fallback applies when a field is unset. */
const DEFAULT_COOLDOWN_MS = 300_000
const DEFAULT_MAX_COOLDOWN_MS = 86_400_000

function CooldownField({ label, valueMs, disabled, onCommit, t }: {
  label: string
  valueMs: number
  disabled: boolean
  onCommit: (ms: number) => void
  t: Translate
}) {
  const id = useId()
  const stored = String(Math.round(valueMs / 1000))
  const [draft, setDraft] = useState<string | undefined>(undefined)
  const text = draft ?? stored
  const invalid = !/^[1-9]\d*$/u.test(text)
  return <div className={css.field}>
    <label htmlFor={id}>{label}</label>
    <input id={id} className={css.number} inputMode="numeric" value={text} disabled={disabled}
      aria-invalid={invalid} aria-describedby={invalid ? `${id}-error` : undefined}
      onChange={(event) => { setDraft(event.target.value) }}
      onBlur={() => {
        setDraft(undefined)
        if (invalid || text === stored) return
        onCommit(Number(text) * 1000)
      }} />
    {invalid ? <span id={`${id}-error`} className={css.error}>{t('fallback.cooldownInvalid')}</span> : null}
  </div>
}

/**
 * Render the collapsed fallback card and, once expanded, the chain editor and advanced fields.
 * @param props - settings hooks, writers, and localized copy.
 * @returns the card under the provider rows.
 */
export function FallbackCard(props: PropsRuntime<'settings.models.footer'> & Face) {
  const { useFallback, useMutation, setOption, t } = props
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const fallback = useFallback(value => value)
  const mutation = useMutation(value => value)
  const value = fallback.value
  const disabled = fallback.status !== 'ready' || !fallback.writable || mutation.busy
  return <SettingsCard anchor="fallback" title={t('fallback.title')} description={t('fallback.description')}
    actions={(
      <Button size="sm" aria-expanded={open} aria-controls={panelId} onClick={() => { setOpen(!open) }}>
        {t(open ? 'fallback.collapse' : 'fallback.expand')}
      </Button>
    )}>
    {open
      ? <div id={panelId} className={css.panel}>
        <ChainEditor {...props} />
        <div className={css.advanced} role="group" aria-label={t('fallback.advanced')}>
          <div className={css.heading}>{t('fallback.advanced')}</div>
          <div className={css.switchRow}>
            <span>{t('fallback.returnToPrimary')}</span>
            <Switch label={t('fallback.returnToPrimary')} checked={value?.returnToPrimary ?? true} disabled={disabled}
              onChange={(next) => { void setOption('returnToPrimary', next) }} />
          </div>
          <div className={css.switchRow}>
            <span>{t('fallback.allowTextOnly')}</span>
            <Switch label={t('fallback.allowTextOnly')} checked={value?.allowTextOnlyWithImages ?? false} disabled={disabled}
              onChange={(next) => { void setOption('allowTextOnlyWithImages', next) }} />
          </div>
          <CooldownField label={t('fallback.defaultCooldown')} valueMs={value?.defaultCooldownMs ?? DEFAULT_COOLDOWN_MS}
            disabled={disabled} t={t} onCommit={(ms) => { void setOption('defaultCooldownMs', ms) }} />
          <CooldownField label={t('fallback.maxCooldown')} valueMs={value?.maxCooldownMs ?? DEFAULT_MAX_COOLDOWN_MS}
            disabled={disabled} t={t} onCommit={(ms) => { void setOption('maxCooldownMs', ms) }} />
        </div>
      </div>
      : null}
  </SettingsCard>
}
