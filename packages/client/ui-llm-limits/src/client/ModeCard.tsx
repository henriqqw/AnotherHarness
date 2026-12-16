/** Models page card choosing whether a conversation resumes after a provider limit. */
import { useId } from 'react'
import { SegmentedControl } from '@squidharness/squid-client-ui-primitives'
import type { ObservableSnapshot } from '@squidharness/squid-client-store'
import type { ConfigFormSnapshot } from '@squidharness/squid-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import { LIMIT_RESUME_MODES } from '@squidharness/squid-llm-limit-resume/client'
import type { LimitResumeMode } from '@squidharness/squid-llm-limit-resume/client'
import type { LimitResumeConfig, ModeMutation } from './mode-preference.ts'
import css from './ModeCard.module.css'

/** Accepted settings, mutation state, and the writer supplied by the plugin. */
export interface ModeCardInjected {
  hooks: {
    limits: ObservableSnapshot<ConfigFormSnapshot<LimitResumeConfig>>
    mutation: ObservableSnapshot<ModeMutation>
  }
  setMode(mode: LimitResumeMode): Promise<void>
}

type Face = InjectFace<ModeCardInjected> & PropsLocale<'llmLimits'>

/** Mode shown before the Host answers, matching the Host default. */
const DEFAULT_MODE: LimitResumeMode = 'ask'

/**
 * Render the accepted resume mode and its explanation.
 * @param props - settings hooks, writer, and localized copy.
 * @returns the card under the provider rows.
 */
export function ModeCard({ useLimits, useMutation, setMode, t }: PropsRuntime<'settings.models.footer'> & Face) {
  const id = useId()
  const limits = useLimits(value => value)
  const mutation = useMutation(value => value)
  const mode = limits.value?.mode ?? DEFAULT_MODE
  const editable = limits.status === 'ready' && limits.writable && !mutation.busy
  return <section className={css.card} aria-labelledby={`${id}-title`}>
    <div className={css.title} id={`${id}-title`}>{t('title')}</div>
    <div className={css.description}>{t('description')}</div>
    <SegmentedControl id={id} label={t('modeLabel')} value={mode} disabled={!editable} className={css.modes}
      options={LIMIT_RESUME_MODES.map(value => ({ value, label: t(`mode.${value}` as const) }))}
      onChange={(next) => { void setMode(next) }} />
    <div className={css.hint} id={`${id}-${mode}-panel`} role="tabpanel" aria-labelledby={`${id}-${mode}`}>
      {mode === 'auto'
        ? t('modeHint.auto', { count: limits.value?.maxConsecutiveResumes })
        : t(`modeHint.${mode}` as const)}
    </div>
    {mutation.failed ? <div className={css.error} role="alert">{t('saveFailed')}</div> : null}
  </section>
}
