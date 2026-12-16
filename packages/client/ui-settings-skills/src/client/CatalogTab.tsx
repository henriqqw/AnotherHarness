/** The Catalog tab: the Add source form, then each source with its refresh state, its bundles, and Remove source in its ⋯ menu. */
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import type { SkillBundleView, SkillSourceId, SkillSourceRequest, SkillSourceView } from '@squidharness/squid-api-remotes/client'
import {
  Button, EmptyState, Input, OverflowMenu, rankByName, SegmentedControl, SettingsCard, SettingsSection, Tag,
} from '@squidharness/squid-client-ui-primitives'
import type { SkillsFailure } from './skills-store.ts'
import {
  failureText, refreshErrorText, removalConfirm, sizeText, sourceLocation, timeText, unavailableText, type SkillsTranslate,
} from './text.ts'
import css from './SkillsSection.module.css'

type SourceKind = SkillSourceRequest['kind']

/** The form that saves a Git URL with an optional ref, or an absolute folder path. */
function AddSourceForm({ t, onAdd }: {
  readonly t: SkillsTranslate
  readonly onAdd: (request: SkillSourceRequest) => Promise<SkillsFailure | null>
}): ReactNode {
  const id = useId()
  const [kind, setKind] = useState<SourceKind>('git')
  const [location, setLocation] = useState('')
  const [ref, setRef] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setSaving(true)
    const trimmedRef = ref.trim()
    const request: SkillSourceRequest = kind === 'local'
      ? { kind, path: location.trim() }
      : { kind, url: location.trim(), ...trimmedRef === '' ? {} : { ref: trimmedRef } }
    const failure = await onAdd(request)
    setSaving(false)
    setError(failure === null ? null : failureText(failure, t))
    if (failure === null) {
      setLocation('')
      setRef('')
    }
  }
  return (
    <form className={css.addForm} onSubmit={(event) => { void submit(event) }} aria-label={t('addSource')}>
      <SegmentedControl
        id={id}
        value={kind}
        label={t('sourceKind')}
        options={[{ value: 'git', label: t('kindGit') }, { value: 'local', label: t('kindLocal') }]}
        onChange={(next) => { setKind(next); setError(null) }}
      />
      <div className={css.addFields} role="tabpanel" id={`${id}-${kind}-panel`} aria-labelledby={`${id}-${kind}`}>
        <Input
          className={css.addInput}
          aria-label={t(kind === 'git' ? 'gitUrl' : 'folderPath')}
          placeholder={t(kind === 'git' ? 'gitUrl' : 'folderPath')}
          value={location}
          onChange={(event) => { setLocation(event.target.value) }}
        />
        {kind === 'git'
          ? (
            <Input
              className={css.refInput}
              aria-label={t('gitRef')}
              placeholder={t('gitRef')}
              value={ref}
              onChange={(event) => { setRef(event.target.value) }}
            />
          )
          : null}
        <Button variant="primary" type="submit" disabled={saving || location.trim() === ''}>{t('addSource')}</Button>
      </div>
      {error === null ? null : <p className={css.error} role="alert">{error}</p>}
    </form>
  )
}

/** A valid bundle's Install, Update, Installed, or Name in use state. */
function BundleAction({ bundle, t, onInstall }: {
  readonly bundle: SkillBundleView
  readonly t: SkillsTranslate
  readonly onInstall: () => void
}): ReactNode {
  switch (bundle.state) {
    case 'absent':
      return <Button variant="primary" onClick={onInstall}>{t('install')}</Button>
    case 'update':
      return <Button variant="outline" onClick={onInstall}>{t('update')}</Button>
    case 'installed':
      return <Tag>{t('installed')}</Tag>
    case 'name-taken':
      return <Tag>{t('nameTaken')}</Tag>
  }
}

/** One source with the bundles that match the search, each list in `rankByName` order. */
interface ListedSource {
  readonly view: SkillSourceView
  readonly bundles: readonly { readonly bundle: SkillBundleView }[]
  readonly invalid: readonly { readonly item: SkillSourceView['invalid'][number] }[]
}

/** One source: where it points, its refresh state, its matching bundles, and its controls. */
function SourceCard({ listed, pending, t, onRefresh, onRemove, onInstall }: {
  readonly listed: ListedSource
  readonly pending: readonly string[]
  readonly t: SkillsTranslate
  readonly onRefresh: (sourceId: SkillSourceId) => void
  readonly onRemove: (sourceId: SkillSourceId) => void
  readonly onInstall: (sourceId: SkillSourceId, name: string) => void
}): ReactNode {
  const { view, bundles, invalid } = listed
  const { source, refresh } = view
  const refreshing = pending.includes(`refresh:${source.id}`)
  const status = refresh.refreshedAt === undefined
    ? t('notRefreshed')
    : [
      t('refreshedAt', { time: timeText(refresh.refreshedAt) }),
      ...refresh.commit === undefined ? [] : [t('commit', { commit: refresh.commit.slice(0, 12) })],
    ].join(' · ')
  return (
    <li data-skill-source={source.id}>
      <SettingsCard
        anchor={`source:${source.id}`}
        title={source.id}
        actions={(
          <>
            <Button variant="outline" disabled={refreshing} onClick={() => { onRefresh(source.id) }}>
              {refreshing ? t('refreshing') : t('refresh')}
            </Button>
            <OverflowMenu
              label={t('moreActions', { name: source.id })}
              disabled={pending.includes(`source:${source.id}`)}
              items={[{
                id: 'remove',
                label: t('removeSource'),
                danger: true,
                confirm: removalConfirm(
                  t('confirmRemoveSourceTitle', { name: source.id }), t('confirmRemoveSourceDescription'), t('removeSource'), t,
                ),
              }]}
              onSelect={() => { onRemove(source.id) }}
            />
          </>
        )}
      >
        <code className={css.location}>{sourceLocation(source)}</code>
        <span className={css.meta}>{status}</span>
        {refresh.error === undefined ? null : <p className={css.error} role="alert">{refreshErrorText(refresh.error, t)}</p>}
        {view.unavailable === undefined ? null : <p className={css.warning}>{unavailableText(view.unavailable, t)}</p>}
        {bundles.length === 0
          ? null
          : (
            <ul className={css.bundles}>
              {bundles.map(({ bundle }) => (
                <li key={bundle.name} className={css.bundle} data-skill-bundle={bundle.name}>
                  <div className={css.cardMain}>
                    <span className={css.name}>{bundle.name}</span>
                    <span className={css.description}>{bundle.description}</span>
                    <span className={css.meta}>{sizeText(bundle.files, bundle.bytes, t)}</span>
                  </div>
                  <BundleAction bundle={bundle} t={t} onInstall={() => { onInstall(source.id, bundle.name) }} />
                </li>
              ))}
            </ul>
          )}
        {invalid.length === 0
          ? null
          : (
            <div className={css.invalid}>
              <h4 className={css.filesHead}>{t('notInstallable')}</h4>
              <ul className={css.bundles}>
                {invalid.map(({ item }) => (
                  <li key={item.path} className={css.bundle} data-skill-invalid={item.path}>
                    <code className={css.location}>{item.path}</code>
                    <span className={css.meta}>{t(`bundle.${item.reason}`)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
      </SettingsCard>
    </li>
  )
}

/**
 * The Add source form and every source whose bundles match the search.
 * @param props - sources, the query, the busy keys, and the actions.
 * @returns the tab's content.
 */
export function CatalogTab({ sources, query, pending, t, onAdd, onRefresh, onRemoveSource, onInstall }: {
  readonly sources: readonly SkillSourceView[]
  readonly query: string
  readonly pending: readonly string[]
  readonly t: SkillsTranslate
  readonly onAdd: (request: SkillSourceRequest) => Promise<SkillsFailure | null>
  readonly onRefresh: (sourceId: SkillSourceId) => void
  readonly onRemoveSource: (sourceId: SkillSourceId) => void
  readonly onInstall: (sourceId: SkillSourceId, name: string) => void
}): ReactNode {
  const trimmed = query.trim()
  const listed: ListedSource[] = sources.map(view => ({
    view,
    bundles: rankByName(view.bundles.map(bundle => ({ name: bundle.name, label: bundle.description, bundle })), trimmed),
    invalid: rankByName(view.invalid.map(item => ({ name: item.name ?? item.path, label: item.path, item })), trimmed),
  }))
  // A source shows while searching only when one of its bundles matches.
  const shown = trimmed === '' ? listed : listed.filter(entry => entry.bundles.length > 0 || entry.invalid.length > 0)
  return (
    <>
      <SettingsSection title={t('addSource')}>
        <SettingsCard>
          <AddSourceForm t={t} onAdd={onAdd} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={t('sourcesSection')}>
        {sources.length === 0
          ? <EmptyState title={t('sourcesEmptyTitle')} description={t('sourcesEmpty')} />
          : shown.length === 0
            ? <EmptyState title={t('noMatches')} />
            : (
              <ul className={css.cards}>
                {shown.map(entry => (
                  <SourceCard
                    key={entry.view.source.id}
                    listed={entry}
                    pending={pending}
                    t={t}
                    onRefresh={onRefresh}
                    onRemove={onRemoveSource}
                    onInstall={onInstall}
                  />
                ))}
              </ul>
            )}
      </SettingsSection>
    </>
  )
}
