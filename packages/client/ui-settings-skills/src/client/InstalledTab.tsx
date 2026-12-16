/** The Installed tab: each installed skill with its origin, its switch, its warnings, View, and Remove. */
import type { ReactNode } from 'react'
import type { InstalledSkillView } from '@squidharness/squid-api-remotes/client'
import { Button, rankByName, Switch, Tag } from '@squidharness/squid-client-ui-primitives'
import { sourceLocation, timeText, type SkillsTranslate } from './text.ts'
import css from './SkillsSection.module.css'

/** One installed skill's row. */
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
    <li className={css.card} data-installed-skill={skill.name} data-status={skill.status}>
      <div className={css.cardHead}>
        <div className={css.cardMain}>
          <span className={css.cardTitle}>
            <span className={css.name}>{skill.name}</span>
            {skill.sourceRemoved ? <Tag>{t('sourceRemoved')}</Tag> : null}
          </span>
          <span className={css.description}>{skill.description}</span>
          <span className={css.meta}>{meta.join(' · ')}</span>
        </div>
        <Switch
          checked={skill.enabled}
          disabled={busy}
          label={t('enable', { name: skill.name })}
          onChange={(enabled) => { onToggle(skill.name, enabled) }}
        />
      </div>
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
      <div className={css.actions}>
        <Button variant="ghost" onClick={() => { onView(skill.name) }}>{t('view')}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => { onRemove(skill.name) }}>{t('remove')}</Button>
      </div>
    </li>
  )
}

/**
 * The installed skills that match the search, in `rankByName` order.
 * @param props - installed skills, the query, the busy keys, and the row actions.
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
  if (skills.length === 0) return <p className={css.status}>{t('installedEmpty')}</p>
  const shown = rankByName(skills.map(skill => ({ name: skill.name, label: skill.description, skill })), query.trim())
  if (shown.length === 0) return <p className={css.status}>{t('noMatches')}</p>
  return (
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
  )
}
