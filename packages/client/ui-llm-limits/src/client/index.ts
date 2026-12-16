/**
 * Browser companion of `@anotherharness/ah-llm-limit-resume` and
 * `@anotherharness/ah-llm-fallback`: the resume mode on the Models page and
 * the resume action on a failed turn, then the Combos section above the
 * providers, the "Fallback for other models" card below them, and the
 * composer chip naming an active fallback. Each group registers only while
 * the Host serves its plugin's configuration namespace, which is the sign
 * that the Host plugin is mounted.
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
// Type-only: the `llmFallback` projection key merge.
import type {} from '@anotherharness/ah-llm-fallback/types'
// Type-only: pulls the composer dock slot.
import type {} from '@anotherharness/ah-client-ui-conversation/client'
import type { ModelCatalog } from '@anotherharness/ah-api-session-controller/types'
import { createSnapshotStore } from '@anotherharness/ah-client-store'
import { CombosSection, type CombosSectionInjected } from './CombosSection.tsx'
import { FallbackCard, type FallbackCardInjected } from './FallbackCard.tsx'
import { ChainPreference, type FallbackConfig } from './fallback-chain.ts'
import { FallbackChip, type FallbackChipInjected } from './FallbackChip.tsx'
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
export type { ChainEditorInjected } from './ChainEditor.tsx'
export type { CombosSectionInjected } from './CombosSection.tsx'
export type { FallbackCardInjected } from './FallbackCard.tsx'
export type { ChainEntryIssue, ComboConfig, ComboIdIssue, FallbackConfig, FallbackOption } from './fallback-chain.ts'
export type { FieldMutation } from './field-preference.ts'
export type { ModeCardInjected } from './ModeCard.tsx'
export type { LimitResumeConfig, ModeMutation } from './mode-preference.ts'
export type { ResumeActionInjected } from './ResumeAction.tsx'

/** Host configuration namespace of `@anotherharness/ah-llm-limit-resume`. */
export const LIMIT_RESUME_NAMESPACE = 'llm-limit-resume'

/** Host configuration namespace of `@anotherharness/ah-llm-fallback`. */
export const FALLBACK_NAMESPACE = 'llm-fallback'

/** Entry id of the Combos section in `settings.models.top`. */
export const COMBOS_ENTRY = 'llm-fallback-combos'

/** Services used by the browser companion. */
export const inject = ['slots', 'locale', 'configForms', 'remote', 'remote.llmLimitResume', 'remote.session']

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

  const fallbackForm = ctx.configForms.get<FallbackConfig>(FALLBACK_NAMESPACE)
  const chain = new ChainPreference(fallbackForm)
  // Its own mutation state, so a failed chain write is not reported as a failed combo write.
  const combosPreference = new ChainPreference(fallbackForm)
  const catalog = createSnapshotStore<ModelCatalog | null>(null)
  const loadCatalog = (): void => {
    ctx.remote.session.modelCatalog().then((response) => {
      if (response.ok) catalog.set(response.value)
    }, () => { /* the editor still edits the chain; entries are only left unchecked */ })
  }
  const editor = (): FallbackCardInjected => {
    loadCatalog()
    return {
      hooks: { fallback: fallbackForm, catalog, mutation: chain.state },
      setChain: next => chain.setChain(next),
      setOption: (field, value) => chain.setOption(field, value),
    }
  }
  const combos = (): CombosSectionInjected => {
    loadCatalog()
    return {
      hooks: { fallback: fallbackForm, catalog, mutation: combosPreference.state },
      setCombos: next => combosPreference.setCombos(next),
    }
  }
  const chipHooks = (): FallbackChipInjected => {
    loadCatalog()
    return { hooks: { catalog } }
  }
  ctx.effect(() => ctx.configForms.whileServed([FALLBACK_NAMESPACE], () => {
    const disposeCombos = ctx.slots.inject('settings.models.top', () => ctx.slots.register({
      name: 'settings.models.top', id: COMBOS_ENTRY, order: 10, locale, inject: combos,
    }, CombosSection))
    const disposeEditor = ctx.slots.inject('settings.models.footer', () => ctx.slots.register({
      name: 'settings.models.footer', id: FALLBACK_NAMESPACE, order: 20, locale, inject: editor,
    }, FallbackCard))
    const disposeChip = ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
      name: 'conversation.composer.dock', id: FALLBACK_NAMESPACE, order: 2, locale, inject: chipHooks,
    }, FallbackChip))
    return () => {
      disposeChip()
      disposeEditor()
      disposeCombos()
    }
  }), 'ui-llm-limits: fallback entries')
}
