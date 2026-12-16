/** The Installed tab: each installed skill with its origin, its switch, its warnings, View, and Remove in its ⋯ menu. */
import type { ReactNode } from 'react'
import type { InstalledSkillView } from '@squidharness/squid-api-remotes/client'
import {
  Button, EmptyState, OverflowMenu, rankByName, SettingsCard, SettingsSection, Switch, Tag,
} from '@squidharness/squid-client-ui-primitives'
import { removalConfirm, sourceLocation, timeText, type SkillsTranslate } from './text.ts'
import css from './SkillsSection.module.css'

/** One installed skill's card. */
function InstalledRow({ skill, busy, t, onToggle, onView, onRemove }: {
  readonly skill: InstalledSkillView
  readonly busy: boolean
  readonly t: SkillsTranslate
  readonly onToggle: (name: string, enabled: boolean) => void
  readonly onView: (name: string) => void
  readonly onRemove: (name: string) => void
}): ReactNode {
  const meta = [
    sourceLocation(skill.origin),
    ...skill.origin.kind === 'git' ? [t('commit', { commit: skill.origin.commit.slice(0, 12) })] : [],
    t('installedAt', { time: timeText(skill.installedAt) }),
  ]
  return (
    <li data-installed-skill={skill.name} data-status={skill.status}>
      <SettingsCard
        anchor={`skill:${skill.name}`}
        className={skill.status === 'modified' ? css.modified : undefined}
        title={skill.name}
        description={skill.description}
        badge={skill.sourceRemoved ? <Tag>{t('sourceRemoved')}</Tag> : undefined}
        actions={(
          <>
            <Button variant="ghost" onClick={() => { onView(skill.name) }}>{t('view')}</Button>
            <Switch
              checked={skill.enabled}
              disabled={busy}
              label={t('enable', { name: skill.name })}
              onChange={(enabled) => { onToggle(skill.name, enabled) }}
            />
            <OverflowMenu
              label={t('moreActions', { name: skill.name })}
              disabled={busy}
              items={[{
                id: 'remove',
                label: t('remove'),
                danger: true,
                confirm: removalConfirm(t('confirmRemoveTitle', { name: skill.name }), t('confirmRemoveDescription'), t('remove'), t),
              }]}
              onSelect={() => { onRemove(skill.name) }}
            />
          </>
        )}
      >
        <span className={css.meta}>{meta.join(' · ')}</span>
        {skill.modifiedPaths === undefined
          ? null
          : (
            <p className={css.warning} role="alert">
              <strong>{t('modified')}</strong>
              {' '}
              {t('modifiedPaths', { paths: skill.modifiedPaths.join(', ') })}
            </p>
          )}
        {skill.shadowedBy?.map(shadow => (
          <p key={`${shadow.view}:${shadow.provider}`} className={css.warning}>
            {t('shadowed', { source: shadow.source, view: shadow.view === 'global' ? t('globalView') : shadow.view })}
          </p>
        ))}
      </SettingsCard>
    </li>
  )
}

/**
 * The installed skills that match the search, in `rankByName` order, under one section header.
 * @param props - installed skills (a pending removal already left out), the query, the busy keys, and the row actions.
 * @returns the tab's content.
 */
export function InstalledTab({ skills, query, pending, t, onToggle, onView, onRemove }: {
  readonly skills: readonly InstalledSkillView[]
  readonly query: string
  readonly pending: readonly string[]
  readonly t: SkillsTranslate
  readonly onToggle: (name: string, enabled: boolean) => void
  readonly onView: (name: string) => void
  readonly onRemove: (name: string) => void
}): ReactNode {
  const shown = rankByName(skills.map(skill => ({ name: skill.name, label: skill.description, skill })), query.trim())
  return (
    <SettingsSection title={t('installedSection')}>
      {skills.length === 0
        ? <EmptyState title={t('installedEmptyTitle')} description={t('installedEmpty')} />
        : shown.length === 0
          ? <EmptyState title={t('noMatches')} />
          : (
            <ul className={css.cards}>
              {shown.map(({ skill }) => (
                <InstalledRow
                  key={skill.name}
                  skill={skill}
                  busy={pending.includes(`skill:${skill.name}`)}
                  t={t}
                  onToggle={onToggle}
                  onView={onView}
                  onRemove={onRemove}
                />
              ))}
            </ul>
          )}
    </SettingsSection>
  )
}
