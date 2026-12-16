/**
 * Skills settings section, browser half: installed skills, the sources the user adds, and the
 * review before each install, over the `skillCatalog` Remote namespace. The section exists only
 * while the Host serves that namespace, and it reads again on `skill-catalog/changed`.
 * Export discipline: packages/client/AGENTS.md.
 */
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@squidharness/squid-client-locale/client'
// Type-only: pulls the settings shell's SlotMap merge (the 'settings.section' entry).
import type {} from '@squidharness/squid-client-ui-settings/client'
import type {} from '@squidharness/squid-client-ui-renderer/client'
// Type-only: the ctx.remote Context merge and the forwarded-event key face.
import type {} from '@squidharness/squid-api-remotes/client'
import type { Context as ClientContext } from '@squidharness/cordis'
import { SkillsSection, type SkillsSectionInjected } from './SkillsSection.tsx'
import { SkillsController } from './skills-store.ts'
import { en, zh, type SkillsLocaleKey } from './locales.ts'

export type { SkillsActions, SkillsSectionInjected, SkillsSectionProps } from './SkillsSection.tsx'
export type { SkillsFailure, SkillReviewState, SkillsSectionState, SkillViewerState } from './skills-store.ts'
export type { SkillsLocaleKey } from './locales.ts'

declare module '@squidharness/squid-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Skills settings section copy. */
    'settings.skills': SkillsLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'settings.skills'

/** Required services (cordis fiber inject); `remote.skillCatalog` exists only while the Host serves it. */
export const inject = ['slots', 'locale', 'remote', 'remote.skillCatalog']

/**
 * Register the Skills section and keep it current with the Host.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-settings-skills: dictionaries')
  const controller = new SkillsController(ctx)
  ctx.effect(() => {
    const refetch = (): void => { void controller.refetch() }
    const disposers = [ctx.remote.$on('skill-catalog/changed', refetch), ctx.on('connection/reset', refetch)]
    return () => { for (const dispose of disposers) dispose() }
  }, 'ui-settings-skills: pushed changes')
  // After Agent presets (20): a skill extends the agents those presets compose.
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    group: 'ai',
    id: 'skills',
    order: 25,
    label: () => ctx.locale.bind(NS)('nav'),
    locale: NS,
    inject: (): SkillsSectionInjected => ({ hooks: { skillsSection: controller.store }, actions: controller }),
  }, SkillsSection))
}
