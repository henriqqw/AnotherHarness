/** General Settings rows for completion notifications (specs/client/0009). */
import { useState } from 'react'
import { Switch } from '@squidharness/squid-client-ui-primitives'
import type { ObservableSnapshot } from '@squidharness/squid-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type {} from '@squidharness/squid-client-ui-settings/client'
import type { NotificationSettings } from './notifications.ts'
import css from './NotificationSettingsRow.module.css'

/** Preference source and writers supplied by the registration. */
export interface NotificationSettingsRowInjected {
  hooks: { notificationSettings: ObservableSnapshot<NotificationSettings> }
  /**
   * Turn notifications on or off; turning on first asks the platform for permission.
   * @returns whether notifications are on afterwards.
   */
  setNotificationsEnabled: (enabled: boolean) => Promise<boolean>
  /** Turn the notification tone on or off. */
  setNotificationSound: (sound: boolean) => void
}

/** Full row props. */
export type NotificationSettingsRowProps =
  PropsRuntime<'settings.general.item'>
  & PropsLocale<'workspace'>
  & InjectFace<NotificationSettingsRowInjected>

/**
 * Render the notification and sound switches. A change applies at once and
 * confirms with the shell's Saved toast; a refused permission keeps the
 * setting off and says so.
 * @param props - preference source, writers, and localized copy.
 * @returns the two rows.
 */
export function NotificationSettingsRow({
  useNotificationSettings, setNotificationsEnabled, setNotificationSound, saved, t,
}: NotificationSettingsRowProps) {
  const settings = useNotificationSettings(value => value)
  const [busy, setBusy] = useState(false)
  const [denied, setDenied] = useState(false)
  return (
    <div className={css.group}>
      <div className={css.row}>
        <div>
          <div className={css.title}>{t('notifications.enabled')}</div>
          <div className={css.description}>{t('notifications.enabled.description')}</div>
          {denied && <div className={css.notice} role="status">{t('notifications.denied')}</div>}
        </div>
        <Switch
          checked={settings.enabled}
          disabled={busy}
          label={t('notifications.enabled')}
          onChange={(next) => {
            setBusy(true)
            setDenied(false)
            void setNotificationsEnabled(next).then((enabled) => {
              if (next && !enabled) setDenied(true)
              else saved?.()
            }).finally(() => { setBusy(false) })
          }}
        />
      </div>
      <div className={css.row}>
        <div>
          <div className={css.title}>{t('notifications.sound')}</div>
          <div className={css.description}>{t('notifications.sound.description')}</div>
        </div>
        <Switch
          checked={settings.sound}
          disabled={!settings.enabled}
          label={t('notifications.sound')}
          onChange={(next) => {
            setNotificationSound(next)
            saved?.()
          }}
        />
      </div>
    </div>
  )
}
