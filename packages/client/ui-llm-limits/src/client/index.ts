/**
 * Browser companion of `@anotherharness/ah-llm-limit-resume`: the resume mode
 * on the Models page and the resume action on a failed turn. Both register
 * only while the Host serves the plugin's configuration namespace, which is
 * the sign that the Host plugin and its Remote are mounted.
 */
import type { Context } from '@anotherharness/cordis'
import type { SessionIdOf } from '@anotherharness/ah-client-ui-slots'
// Type-only: pulls the generated Remote API and the ctx.remote merge.
import type {} from '@anotherharness/ah-api-remotes/client'
// Type-only: pulls the turn-error-actions slot.
import type {} from '@anotherharness/ah-client-ui-chat/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@anotherharness/ah-client-locale/client'
// Type-only: pulls the renderer-owned slots service.
import type {} from '@anotherharness/ah-client-ui-renderer/client'
// Type-only: pulls the Session standard useProjection seat.
import type {} from '@anotherharness/ah-client-ui-session/client'
// Type-only: pulls ctx.configForms.
import type {} from '@anotherharness/ah-client-ui-settings/client'
// Type-only: pulls the Models page footer slot.
import type {} from '@anotherharness/ah-client-ui-settings-models/client'
// Type-only: the `llmLimitResume` projection key merge.
import type {} from '@anotherharness/ah-llm-limit-resume/client'
import { ModeCard, type ModeCardInjected } from './ModeCard.tsx'
import { ModePreference, type LimitResumeConfig } from './mode-preference.ts'
import { ResumeAction, type ResumeActionInjected } from './ResumeAction.tsx'
import { en, zh } from './locales.ts'

declare module '@anotherharness/ah-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Resume-at-reset mode and failure-row action copy. */
    llmLimits: keyof typeof en
  }
}

export { AUTO_GRACE_MS } from './ResumeAction.tsx'
export type { ModeCardInjected } from './ModeCard.tsx'
export type { LimitResumeConfig, ModeMutation } from './mode-preference.ts'
export type { ResumeActionInjected } from './ResumeAction.tsx'

/** Host configuration namespace of `@anotherharness/ah-llm-limit-resume`. */
export const LIMIT_RESUME_NAMESPACE = 'llm-limit-resume'

/** Services used by the browser companion. */
export const inject = ['slots', 'locale', 'configForms', 'remote', 'remote.llmLimitResume']

/**
 * Register the mode card and the failure-row action while the Host serves the namespace.
 * @param ctx - browser plugin context.
 */
export function apply(ctx: Context): void {
  const locale = 'llmLimits'
  ctx.effect(() => ctx.locale.register(locale, { en, zh }), 'ui-llm-limits: dictionaries')
  const form = ctx.configForms.get<LimitResumeConfig>(LIMIT_RESUME_NAMESPACE)
  const preference = new ModePreference(form)
  const card = (): ModeCardInjected => ({
    hooks: { limits: form, mutation: preference.state },
    setMode: mode => preference.setMode(mode),
  })
  const action = (sessionId: SessionIdOf): ResumeActionInjected => ({
    hooks: { limits: form },
    schedule: turn => ctx.remote.llmLimitResume.schedule({ sessionId, turn }),
    cancel: resumeId => ctx.remote.llmLimitResume.cancel({ sessionId, resumeId }),
  })
  ctx.effect(() => ctx.configForms.whileServed([LIMIT_RESUME_NAMESPACE], () => {
    const disposeCard = ctx.slots.inject('settings.models.footer', () => ctx.slots.register({
      name: 'settings.models.footer', id: LIMIT_RESUME_NAMESPACE, order: 10, locale, inject: card,
    }, ModeCard))
    const disposeAction = ctx.slots.inject('conversation.chat.turn-error-actions', () => ctx.slots.register({
      name: 'conversation.chat.turn-error-actions', id: LIMIT_RESUME_NAMESPACE, order: 10, locale, inject: action,
    }, ResumeAction))
    return () => {
      disposeAction()
      disposeCard()
    }
  }), 'ui-llm-limits: entries')
}
