/**
 * "Fallback for other models", collapsed at the foot of the Models page: the
 * ordered fallback chain of `llm-fallback` for a model outside any combo, then
 * its advanced fields — the default and longest cooldown, whether to return to
 * the original model, and whether a text-only model may take a request with
 * images. Each change writes its one field through the `llm-fallback` form.
 */
import { useId, useState } from 'react'
import { Button, Input, SettingsCard, Switch } from '@squidharness/squid-client-ui-primitives'
import type { ModelCatalog } from '@squidharness/squid-api-session-controller/types'
import type { ObservableSnapshot } from '@squidharness/squid-client-store'
import type { ConfigFormSnapshot } from '@squidharness/squid-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { FallbackRoute } from '@squidharness/squid-llm-fallback/types'
import type { FallbackAdvancedField, FallbackConfig } from './fallback-chain.ts'
import type { FieldMutation } from './field-preference.ts'
import { RouteList } from './RouteList.tsx'
import css from './LimitsCards.module.css'

/** Accepted settings, the model catalog, mutation state, and the writers supplied by the plugin. */
export interface FallbackCardInjected {
  hooks: {
    fallback: ObservableSnapshot<ConfigFormSnapshot<FallbackConfig>>
    catalog: ObservableSnapshot<ModelCatalog | null>
    mutation: ObservableSnapshot<FieldMutation>
  }
  setChain(chain: readonly FallbackRoute[]): Promise<void>
  setAdvanced(field: FallbackAdvancedField, value: number | boolean): Promise<boolean>
}

type Face = InjectFace<FallbackCardInjected> & PropsLocale<'llmLimits'>
type Translate = Face['t']

const NO_CHAIN: readonly FallbackRoute[] = []

/** `llm-fallback`'s defaults, shown before the Host answers (spec llm/0003). */
const DEFAULT_COOLDOWN_MS = 300_000
const DEFAULT_MAX_COOLDOWN_MS = 86_400_000

/**
 * Parse a seconds field into whole milliseconds.
 * @param text - the typed value.
 * @returns the milliseconds, or undefined when the text is not a positive whole number of seconds.
 */
export function secondsToMs(text: string): number | undefined {
  if (!/^\d+$/.test(text.trim())) return undefined
  const seconds = Number(text.trim())
  return seconds >= 1 && Number.isSafeInteger(seconds * 1000) ? seconds * 1000 : undefined
}

function SecondsField({ field, label, ms, disabled, write }: {
  field: 'defaultCooldownMs' | 'maxCooldownMs'
  label: string
  ms: number
  disabled: boolean
  write: (field: FallbackAdvancedField, value: number) => void
}) {
  const id = useId()
  const shown = String(Math.round(ms / 1000))
  const [text, setText] = useState<string | undefined>(undefined)
  const commit = (): void => {
    const next = text === undefined ? undefined : secondsToMs(text)
    setText(undefined)
    if (next !== undefined && next !== ms) write(field, next)
  }
  return (
    <label className={css['field']} htmlFor={id}>
      {label}
      <Input
        id={id}
        inputMode="numeric"
        value={text ?? shown}
        disabled={disabled}
        aria-invalid={text !== undefined && secondsToMs(text) === undefined}
        onChange={(event) => { setText(event.target.value) }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
          if (event.key === 'Escape') setText(undefined)
        }}
      />
    </label>
  )
}

function Advanced({ value, disabled, write, t }: {
  value: FallbackConfig | undefined
  disabled: boolean
  write: (field: FallbackAdvancedField, value: number | boolean) => void
  t: Translate
}) {
  return (
    <div className={css['advanced']}>
      <div className={css['hint']}>{t('fallback.advanced')}</div>
      <SecondsField
        field="defaultCooldownMs"
        label={t('fallback.defaultCooldown')}
        ms={value?.defaultCooldownMs ?? DEFAULT_COOLDOWN_MS}
        disabled={disabled}
        write={write}
      />
      <SecondsField
        field="maxCooldownMs"
        label={t('fallback.maxCooldown')}
        ms={value?.maxCooldownMs ?? DEFAULT_MAX_COOLDOWN_MS}
        disabled={disabled}
        write={write}
      />
      <div className={css['fieldRow']}>
        <Switch
          label={t('fallback.returnToPrimary')}
          checked={value?.returnToPrimary ?? true}
          disabled={disabled}
          onChange={(next) => { write('returnToPrimary', next) }}
        />
        <span className={css['hint']} aria-hidden="true">{t('fallback.returnToPrimary')}</span>
      </div>
      <div className={css['fieldRow']}>
        <Switch
          label={t('fallback.allowTextOnly')}
          checked={value?.allowTextOnlyWithImages ?? false}
          disabled={disabled}
          onChange={(next) => { write('allowTextOnlyWithImages', next) }}
        />
        <span className={css['hint']} aria-hidden="true">{t('fallback.allowTextOnly')}</span>
      </div>
    </div>
  )
}

/**
 * Render the collapsed fallback card.
 * @param props - settings hooks, writers, the page's health facts, and localized copy.
 * @returns the card under the provider cards.
 */
export function FallbackCard(props: PropsRuntime<'settings.models.footer'> & Face) {
  const { useFallback, useCatalog, useMutation, setChain, setAdvanced, t, health } = props
  const fallback = useFallback(value => value)
  const catalog = useCatalog(value => value)
  const mutation = useMutation(value => value)
  const [open, setOpen] = useState(false)
  const chain = fallback.value?.chain ?? NO_CHAIN
  const disabled = fallback.status !== 'ready' || !fallback.writable || mutation.busy
  return (
    <SettingsCard
      anchor="fallback"
      title={t('fallback.title')}
      description={t('fallback.description')}
      actions={(
        <Button size="sm" aria-expanded={open} onClick={() => { setOpen(!open) }}>
          {open ? t('fallback.hide') : t('fallback.show')}
        </Button>
      )}
    >
      {open
        ? (
          <>
            <RouteList
              entries={chain}
              onChange={(next) => { void setChain(next) }}
              catalog={catalog}
              health={health}
              disabled={disabled}
              label={t('fallback.listLabel')}
              empty={t('fallback.empty')}
              t={t}
            />
            <Advanced
              value={fallback.value}
              disabled={disabled}
              write={(field, value) => { void setAdvanced(field, value) }}
              t={t}
            />
            {mutation.failed ? <div className={css['error']} role="alert">{t('fallback.saveFailed')}</div> : null}
          </>
        )
        : null}
    </SettingsCard>
  )
}
