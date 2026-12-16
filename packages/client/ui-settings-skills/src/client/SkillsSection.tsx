/**
 * The Skills settings page: Installed and Catalog tabs under one search field,
 * and their dialogs. Remove and Remove source hide their item behind an undo
 * toast and write when the toast ends, when another removal starts, or when
 * the page unmounts; Undo writes nothing.
 */
import { useEffect, useId, useState, type ReactNode } from 'react'
import {
  Input, SegmentedTabs, SettingsPage, UndoToast, useDeferredRemoval,
} from '@squidharness/squid-client-ui-primitives'
import type { SnapshotStore } from '@squidharness/squid-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { SkillsController, SkillsSectionState } from './skills-store.ts'
import { CatalogTab } from './CatalogTab.tsx'
import { InstalledTab } from './InstalledTab.tsx'
import { ReviewDialog, ViewerDialog } from './dialogs.tsx'
import { failureText } from './text.ts'
import css from './SkillsSection.module.css'

/** The controller methods the section calls. */
export type SkillsActions = Pick<SkillsController,
  | 'load' | 'addSource' | 'removeSource' | 'refresh' | 'setEnabled' | 'remove'
  | 'openReview' | 'openReviewFile' | 'confirmInstall' | 'closeReview'
  | 'openViewer' | 'openViewerFile' | 'closeViewer'>

/** What the plugin injects into the section. */
export interface SkillsSectionInjected {
  hooks: { skillsSection: SnapshotStore<SkillsSectionState> }
  actions: SkillsActions
}

/** Props assembled by the settings renderer. */
export type SkillsSectionProps = PropsRuntime<'settings.section'> & PropsLocale<'settings.skills'> & InjectFace<SkillsSectionInjected>

type SkillsTab = 'installed' | 'catalog'

/** Pending-removal key prefixes, matching the controller's busy keys. */
const SKILL = 'skill:'
const SOURCE = 'source:'

/**
 * Render the section.
 * @param props - the section's state hook, its actions, and localized text.
 * @returns the Skills section.
 */
export function SkillsSection({ useSkillsSection, actions, t }: SkillsSectionProps): ReactNode {
  const state = useSkillsSection(value => value)
  const id = useId()
  const [tab, setTab] = useState<SkillsTab>('installed')
  const [query, setQuery] = useState('')
  const removal = useDeferredRemoval()
  useEffect(() => { void actions.load() }, [actions])
  const viewer = state.viewer
  const viewed = viewer === null ? undefined : state.installed.find(skill => skill.name === viewer.name)
  const installed = state.installed.filter(skill => removal.pending !== SKILL + skill.name)
  const sources = state.sources.filter(view => removal.pending !== SOURCE + view.source.id)
  const panel = tab === 'installed'
    ? (
      <InstalledTab
        skills={installed}
        query={query}
        pending={state.pending}
        t={t}
        onToggle={(name, enabled) => { void actions.setEnabled(name, enabled) }}
        onView={(name) => { void actions.openViewer(name) }}
        onRemove={(name) => { removal.remove(SKILL + name, () => { void actions.remove(name) }) }}
      />
    )
    : (
      <CatalogTab
        sources={sources}
        query={query}
        pending={state.pending}
        t={t}
        onAdd={request => actions.addSource(request)}
        onRefresh={(sourceId) => { void actions.refresh(sourceId) }}
        onRemoveSource={(sourceId) => { removal.remove(SOURCE + sourceId, () => { void actions.removeSource(sourceId) }) }}
        onInstall={(sourceId, name) => { void actions.openReview(sourceId, name) }}
      />
    )
  return (
    <SettingsPage title={t('nav')} description={t('intro')}>
      <div className={css.toolbar}>
        <SegmentedTabs
          items={[
            { value: 'installed', label: t('tabInstalled'), id: `${id}-installed`, panelId: `${id}-installed-panel` },
            { value: 'catalog', label: t('tabCatalog'), id: `${id}-catalog`, panelId: `${id}-catalog-panel` },
          ]}
          value={tab}
          onChange={setTab}
          label={t('tabsLabel')}
        />
        <Input
          type="search"
          className={css.search}
          aria-label={t('search')}
          placeholder={t('search')}
          value={query}
          onChange={(event) => { setQuery(event.target.value) }}
        />
      </div>
      {state.error === null ? null : <p className={css.error} role="alert">{failureText(state.error, t)}</p>}
      {state.notice === null ? null : <p className={css.error} role="alert">{failureText(state.notice, t)}</p>}
      <div role="tabpanel" id={`${id}-${tab}-panel`} aria-labelledby={`${id}-${tab}`} className={css.panel}>
        {state.status === 'ready' ? panel : state.status === 'error' ? null : <p className={css.status}>{t('loading')}</p>}
      </div>
      {state.review === null
        ? null
        : (
          <ReviewDialog
            review={state.review}
            t={t}
            onFile={(path) => { void actions.openReviewFile(path) }}
            onConfirm={() => { void actions.confirmInstall() }}
            onClose={() => { actions.closeReview() }}
          />
        )}
      {viewer === null || viewed === undefined
        ? null
        : (
          <ViewerDialog
            skill={viewed}
            file={viewer.file}
            error={viewer.error}
            t={t}
            onFile={(path) => { void actions.openViewerFile(path) }}
            onClose={() => { actions.closeViewer() }}
          />
        )}
      {removal.pending === undefined
        ? null
        : (
          <UndoToast
            removal={removal}
            text={removal.pending.startsWith(SOURCE)
              ? t('removedSource', { name: removal.pending.slice(SOURCE.length) })
              : t('removedSkill', { name: removal.pending.slice(SKILL.length) })}
            undoLabel={t('undo')}
          />
        )}
    </SettingsPage>
  )
}
