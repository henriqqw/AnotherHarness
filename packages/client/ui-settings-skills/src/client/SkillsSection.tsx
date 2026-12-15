/** The Skills settings section: Installed and Catalog tabs under one search field, and their dialogs. */
import { useEffect, useId, useState, type ReactNode } from 'react'
import type { SkillSourceId } from '@anotherharness/ah-api-remotes/client'
import { Input, SegmentedTabs } from '@anotherharness/ah-client-ui-primitives'
import type { SnapshotStore } from '@anotherharness/ah-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@anotherharness/ah-client-ui-slots'
import type { SkillsController, SkillsSectionState } from './skills-store.ts'
import { CatalogTab } from './CatalogTab.tsx'
import { InstalledTab } from './InstalledTab.tsx'
import { ConfirmDialog, ReviewDialog, ViewerDialog } from './dialogs.tsx'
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

/** A removal waiting on its confirmation. */
type Confirmation = { readonly kind: 'skill'; readonly name: string } | { readonly kind: 'source'; readonly sourceId: SkillSourceId }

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
  const [confirm, setConfirm] = useState<Confirmation | null>(null)
  useEffect(() => { void actions.load() }, [actions])
  const viewer = state.viewer
  const viewed = viewer === null ? undefined : state.installed.find(skill => skill.name === viewer.name)
  const panel = tab === 'installed'
    ? (
      <InstalledTab
        skills={state.installed}
        query={query}
        pending={state.pending}
        t={t}
        onToggle={(name, enabled) => { void actions.setEnabled(name, enabled) }}
        onView={(name) => { void actions.openViewer(name) }}
        onRemove={(name) => { setConfirm({ kind: 'skill', name }) }}
      />
    )
    : (
      <CatalogTab
        sources={state.sources}
        query={query}
        pending={state.pending}
        t={t}
        onAdd={request => actions.addSource(request)}
        onRefresh={(sourceId) => { void actions.refresh(sourceId) }}
        onRemoveSource={(sourceId) => { setConfirm({ kind: 'source', sourceId }) }}
        onInstall={(sourceId, name) => { void actions.openReview(sourceId, name) }}
      />
    )
  return (
    <section className={css.section}>
      <h2 className={css.title}>{t('nav')}</h2>
      <p className={css.intro}>{t('intro')}</p>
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
          className={css.search as string}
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
      {confirm === null
        ? null
        : confirm.kind === 'skill'
          ? (
            <ConfirmDialog
              title={t('confirmRemoveTitle', { name: confirm.name })}
              description={t('confirmRemoveDescription')}
              confirmLabel={t('remove')}
              t={t}
              onConfirm={() => { setConfirm(null); void actions.remove(confirm.name) }}
              onCancel={() => { setConfirm(null) }}
            />
          )
          : (
            <ConfirmDialog
              title={t('confirmRemoveSourceTitle', { name: confirm.sourceId })}
              description={t('confirmRemoveSourceDescription')}
              confirmLabel={t('removeSource')}
              t={t}
              onConfirm={() => { setConfirm(null); void actions.removeSource(confirm.sourceId) }}
              onCancel={() => { setConfirm(null) }}
            />
          )}
    </section>
  )
}
