/**
 * The Agent presets Settings page: the roster grouped into built-in and
 * custom presets, the new-task default, mode help, a read-only view of each
 * composition, and the Creator-mode entries. "+ New preset", Duplicate, and
 * Edit open a Creator-mode task; Duplicate and Edit seed its composer with a
 * localized request naming the preset, and nothing is sent until the user
 * sends it. The page offers no destructive action: the preset registry is
 * read-only from the client.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Button, EmptyState, IconPlusOutlineRegular, Modal, OverflowMenu, SettingsCard, SettingsPage, SettingsSection, Tag,
  type OverflowMenuItem,
} from '@squidharness/squid-client-ui-primitives'
import type { ObservableSnapshot, SnapshotStore } from '@squidharness/squid-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { AgentPresetRow } from '@squidharness/squid-agent-preset-registry/types'
import type { AgentPresetSectionState } from './section-store.ts'
import { isBuiltInPreset, presetDisplayText } from './locales.ts'
import { requiresCodingTools } from './settings-store.ts'
import { PresetGuideDialog, presetGuide, trapPresetReaderTab, type PresetGuidePage } from './PresetGuideDialog.tsx'
import css from './AgentPresetSection.module.css'

/** Settings actions and their shared controller state. */
export interface AgentPresetSectionInjected {
  hooks: {
    agentPresetSection: SnapshotStore<AgentPresetSectionState>
    /** Shared Coding Tools preference; off hides the built-in PTC and Minimal cards. */
    developerTools: ObservableSnapshot<boolean>
  }
  /**
   * Stage the `cordis` preset and start a Creator-mode task; absent without a conversation flow.
   * @param prompt - request to seed the new task's composer with; nothing is sent.
   */
  startCreatorDraft?: (prompt?: string) => void
  load: () => Promise<void>
  /** Open one preset's declared composition in the read-only viewer. */
  view: (id: string) => Promise<void>
  /** Close the read-only viewer. */
  closeView: () => void
  makeDefault: (id: string) => Promise<void>
}
/** Props assembled by the settings renderer. */
export type AgentPresetSectionProps = PropsRuntime<'settings.section'> & PropsLocale<'settings.agentPreset'> & InjectFace<AgentPresetSectionInjected>

/** The ⋯ menu actions of one preset. */
type PresetAction = 'duplicate' | 'edit' | 'view'

/** Render the roster with its default, mode help, composition viewer, and the Creator-mode entries.
 * @param props Settings actions, snapshot hooks and localized text.
 * @returns The preset settings page.
 */
export function AgentPresetSection({
  useAgentPresetSection, load, view, closeView, makeDefault, startCreatorDraft,
  close: closeSettings, useDeveloperTools, t,
}: AgentPresetSectionProps) {
  const state = useAgentPresetSection(value => value)
  const developerTools = useDeveloperTools(enabled => enabled)
  const [guide, setGuide] = useState<{
    content: NonNullable<ReturnType<typeof presetGuide>>
    page: PresetGuidePage
  } | null>(null)
  const viewedFrom = useRef<string | null>(null)
  const closeViewOnUnmount = useRef(closeView)
  useEffect(() => { void load() }, [load])
  useLayoutEffect(() => { closeViewOnUnmount.current = closeView }, [closeView])
  useEffect(() => () => { closeViewOnUnmount.current() }, [])
  // Focus returns to the ⋯ trigger of the card the viewer was opened from.
  const closeViewer = () => {
    closeView()
    const id = viewedFrom.current
    if (id === null) return
    const card = [...document.querySelectorAll<HTMLElement>('[data-agent-preset-id]')]
      .find(item => item.dataset['agentPresetId'] === id)
    card?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus()
  }
  const viewed = state.view
  const viewedRow = viewed === null ? undefined : state.rows.find(row => row.id === viewed.id)
  const viewedTitle = viewed === null ? '' : viewedRow === undefined ? viewed.title : presetDisplayText(viewedRow, t).name
  // Creator mode authors presets in conversation; it needs the flow to land a
  // session in and the self-referential preset on the roster.
  const creator = startCreatorDraft !== undefined && state.rows.some(row => row.id === 'cordis') ? startCreatorDraft : undefined
  const startDraft = (prompt?: string): void => {
    /* v8 ignore next -- every caller renders only while the Creator flow exists. */
    if (creator === undefined) return
    creator(prompt)
    closeSettings()
  }
  const act = (row: AgentPresetRow, name: string, action: PresetAction): void => {
    switch (action) {
      case 'duplicate':
        startDraft(t('duplicateRequest', { name, id: row.id }))
        return
      case 'edit':
        startDraft(t('editRequest', { name, id: row.id }))
        return
      case 'view':
        viewedFrom.current = row.id
        void view(row.id)
    }
  }
  const newPreset = creator === undefined
    ? undefined
    : (
      <Button variant="primary" icon={<IconPlusOutlineRegular size={14} />} disabled={state.saving} onClick={() => { startDraft() }}>
        {t('newPreset')}
      </Button>
    )
  const card = (row: AgentPresetRow, builtIn: boolean) => {
    const display = presetDisplayText(row, t)
    const help = presetGuide(row.id, builtIn ? 'system' : 'user')
    const broken = row.broken !== undefined
    const items: OverflowMenuItem[] = [
      ...creator === undefined ? [] : [{ id: 'duplicate', label: t('duplicate') }],
      // A built-in preset is read, never edited; a custom one is edited in
      // Creator mode. Every preset keeps the read-only viewer, because a
      // broken preset's declaration is where its diagnostic points.
      ...creator === undefined || builtIn ? [] : [{ id: 'edit', label: t('edit') }],
      { id: 'view', label: t('view') },
    ]
    const selection = row.isDefault ? t('inUse') : t('use')
    return (
      <li key={row.id} data-agent-preset-id={row.id} className={css.item}>
        <SettingsCard
          anchor={`preset:${row.id}`}
          title={display.name}
          description={display.description ?? t('noDescription')}
          className={[row.isDefault ? css.cardActive : undefined, broken ? css.cardBroken : undefined].filter(Boolean).join(' ')}
          badge={broken ? <Tag tone="solid" className={css.brokenBadge}>{t('brokenBadge')}</Tag> : undefined}
          actions={(
            <>
              {broken ? null : (
                <Button
                  size="sm"
                  variant={row.isDefault ? 'ghost' : 'outline'}
                  aria-pressed={row.isDefault}
                  aria-label={`${selection}: ${display.name}`}
                  disabled={row.isDefault || state.saving}
                  onClick={() => { void makeDefault(row.id) }}
                >
                  {selection}
                </Button>
              )}
              <OverflowMenu
                label={`${t('moreActions')}: ${display.name}`}
                items={items}
                onSelect={(id) => { act(row, display.name, id as PresetAction) }}
              />
            </>
          )}
        >
          <code className={css.cardId}>{row.id}</code>
          {broken ? <p className={css.brokenReason} role="alert">{row.broken}</p> : null}
          {help === undefined ? null : (
            <div className={css.cardHelp}>
              <Button variant="ghost" size="sm" className={css.helpButton} aria-label={`${t('modeExplanation')}: ${display.name}`}
                onClick={() => { setGuide({ content: help, page: 'explanation' }) }}>{t('modeExplanation')}</Button>
              <Button variant="ghost" size="sm" className={css.helpButton} aria-label={`${t('howToUse')}: ${display.name}`}
                onClick={() => { setGuide({ content: help, page: 'usage' }) }}>{t('howToUse')}</Button>
            </div>
          )}
        </SettingsCard>
      </li>
    )
  }
  return (
    <SettingsPage title={t('nav')} description={t('sectionIntro')} action={newPreset}>
      {state.error === null ? null : <p className={css.error} role="alert">{state.error}</p>}
      {([true, false] as const).map((builtIn) => {
        const rows = state.rows.filter(row => isBuiltInPreset(row) === builtIn
          && (developerTools || !requiresCodingTools(row)))
        // The custom section is where a preset of one's own appears, so it
        // stays with an empty state while the roster has none.
        if (rows.length === 0 && builtIn) return null
        return (
          <SettingsSection key={String(builtIn)} title={t(builtIn ? 'builtInGroup' : 'customGroup')}>
            {rows.length === 0
              ? <EmptyState title={t('customEmpty')} description={t(creator === undefined ? 'customEmptyNoCreator' : 'customEmptyDescription')} />
              : <ul className={css.cards}>{rows.map(row => card(row, builtIn))}</ul>}
          </SettingsSection>
        )
      })}
      {guide === null
        ? null
        : <PresetGuideDialog guide={guide.content} initialPage={guide.page} t={t} onClose={() => { setGuide(null) }} />}
      <Modal open={viewed !== null} onClose={closeViewer} closeLabel={t('close')}
        onKeyDownCapture={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            closeViewer()
          } else trapPresetReaderTab(event)
        }}
        title={viewed === null ? '' : `${t('view')} · ${viewedTitle}`} className={css.dialog as string}
        footer={<Button variant="outline" autoFocus onClick={closeViewer}>{t('close')}</Button>}>
        {viewed === null ? null : <pre className={css.viewerCode}>{viewed.content}</pre>}
      </Modal>
    </SettingsPage>
  )
}
