/**
 * The site-icon controls in a pi-ai provider's editor. "Use site icon" asks
 * the Host to fetch `/favicon.ico` from the provider's own origin, only on
 * that click, and stores the returned data URI in the profile's `icon` field
 * through the settings write. "Remove icon" unsets the field, so the card
 * shows its bundled mark or monogram again. Any failure stores nothing.
 */

import { useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@anotherharness/ah-client-ui-primitives'
import type { SiteIconOutcome } from './health.ts'
import type { ModelsOperations } from './operations.ts'
import type { ModelsKey } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Props of {@link SiteIconControls}. */
export interface SiteIconControlsProps {
  /** Settings namespace of the profile. */
  settingsNs: string
  /** Path from that namespace's section root to the profile. */
  settingsPath: readonly string[]
  /** The stored icon, when the profile has one. */
  icon: string | undefined
  /** Fetch the site icon; absent while the Host serves no `providerHealth`. */
  fetchIcon: (() => Promise<SiteIconOutcome>) | undefined
  /** The settings write. */
  operations: ModelsOperations
  /** Reload the page after a write landed. */
  reload: () => Promise<void>
  /** Disable writes (read-only settings provider). */
  readOnly: boolean
  /** Section copy. */
  t: (key: ModelsKey) => string
}

/**
 * Render the site-icon controls.
 * @param props - the profile address, the stored icon, and the calls.
 * @returns the controls, or nothing when there is neither an icon to remove nor a way to fetch one.
 */
export function SiteIconControls(props: SiteIconControlsProps): ReactNode {
  const { t, fetchIcon, icon } = props
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | undefined>(undefined)
  if (fetchIcon === undefined && icon === undefined) return null
  const path = [...props.settingsPath, 'icon']

  const run = async (work: () => Promise<string | undefined>): Promise<void> => {
    setBusy(true)
    setFailure(undefined)
    try {
      const failed = await work()
      if (failed !== undefined) setFailure(failed)
    } finally {
      setBusy(false)
    }
  }

  const write = async (op: { op: 'set'; path: string[]; value: string } | { op: 'unset'; path: string[] }): Promise<string | undefined> => {
    const written = await props.operations.writeSettings(props.settingsNs, [op], undefined)
    if (written.kind !== 'written') return written.message
    await props.reload()
    return undefined
  }

  const adoptSiteIcon = (fetch: () => Promise<SiteIconOutcome>) => run(async () => {
    const outcome = await fetch()
    if (outcome.kind === 'failed') return t(outcome.key)
    return write({ op: 'set', path, value: outcome.icon })
  })

  return (
    <div className={styles['siteIcon']}>
      <div className={styles['siteIconActions']}>
        {fetchIcon === undefined
          ? null
          : (
            <Button size="sm" disabled={props.readOnly || busy} onClick={() => { void adoptSiteIcon(fetchIcon) }}>
              {busy ? t('siteIconFetching') : t('siteIcon')}
            </Button>
          )}
        {icon === undefined
          ? null
          : (
            <Button size="sm" disabled={props.readOnly || busy} onClick={() => { void run(() => write({ op: 'unset', path })) }}>
              {t('siteIconRemove')}
            </Button>
          )}
      </div>
      {fetchIcon === undefined ? null : <p className={styles['advancedHint']}>{t('siteIconHint')}</p>}
      {failure === undefined ? null : <p role="alert" className={styles['error']}>{failure}</p>}
    </div>
  )
}
