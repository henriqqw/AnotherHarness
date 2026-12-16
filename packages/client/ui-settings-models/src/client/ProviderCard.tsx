/**
 * One provider card on the Models page: the provider's glyph, display name,
 * base URL host, and model count; one status dot, the latest health check
 * when the user ran one and the credential state otherwise; and Test, Edit,
 * and a ⋯ menu with Duplicate and Remove. Remove asks first and is then
 * deferred behind the page's undo toast. The body holds whatever the page
 * opens inside the card, such as the editor.
 */

import type { ReactNode } from 'react'
import { Button, OverflowMenu, ProviderGlyph, SettingsCard, StateDot, Tag } from '@anotherharness/ah-client-ui-primitives'
import { endpointHost, providerCopy } from './provider-targets.ts'
import type { ProviderIdentity } from './provider-targets.ts'
import type { ProviderRow } from './store.ts'
import type { ProviderHealthView } from './slot-contract.ts'
import type { ModelsKey } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Props of {@link ProviderCard}. */
export interface ProviderCardProps {
  /** The joined row the card shows. */
  row: ProviderRow
  /** The identity action copy names. */
  identity: ProviderIdentity
  /** Section copy. */
  t: (key: ModelsKey) => string
  /** The latest health check, when the user ran one since the page loaded. */
  health: ProviderHealthView | undefined
  /** Run one check; absent while the Host serves no `providerHealth`. */
  onTest: (() => void) | undefined
  /** Whether Test is unavailable, such as while a check of this provider runs. */
  testDisabled: boolean
  /** Toggle the editor. */
  onEdit: () => void
  /** Whether Edit is unavailable. */
  editDisabled: boolean
  /** Whether the editor is open. */
  editOpen: boolean
  /** Open Add provider on Other with this provider's values; absent when they are unknown. */
  onDuplicate: (() => void) | undefined
  /** Remove after the menu's confirm step; absent when no user layer owns the profile. */
  onRemove: (() => void) | undefined
  /** Whether Remove also removes the page-managed API key. */
  removesKey: boolean
  /** Whether the menu is unavailable, such as for a read-only document. */
  menuDisabled: boolean
  /** The card body. */
  children?: ReactNode
}

/** The card's description line: base URL host and model count, as known. */
function description(row: ProviderRow, t: (key: ModelsKey) => string): string {
  const parts: string[] = []
  const host = endpointHost(row.entry.baseURL)
  if (host !== undefined) parts.push(host)
  if (row.modelCount !== undefined) {
    parts.push(row.modelCount === 1 ? t('modelCountOne') : t('modelCount').replace('{count}', String(row.modelCount)))
  }
  return parts.join(' · ')
}

/** The credential dot shown until the user checks the provider. */
function credentialDot(row: ProviderRow, t: (key: ModelsKey) => string): ReactNode {
  if (row.credential?.configured === true) {
    return (
      <span
        className={`${styles['credentialDot']} ${styles['credentialDotConfigured']}`}
        role="img"
        aria-label={t('credentialConfigured')}
        title={t('credentialConfigured')}
      />
    )
  }
  if (row.apiKeyEnv !== undefined && row.credential?.configured === false) {
    return (
      <span
        className={`${styles['credentialDot']} ${styles['credentialDotMissing']}`}
        role="img"
        aria-label={t('credentialMissing')}
        title={t('credentialMissing')}
      />
    )
  }
  return null
}

/**
 * Render one provider card.
 * @param props - the row, its health, and the card's actions.
 * @returns the card.
 */
export function ProviderCard(props: ProviderCardProps): ReactNode {
  const { row, identity, t, health } = props
  const status = health === undefined
    ? credentialDot(row, t)
    : (
      <span className={styles['healthStatus']} data-health-state={health.state}>
        <StateDot state={health.state} />
        <span>{health.label}</span>
      </span>
    )
  return (
    <SettingsCard
      anchor={`provider:${row.entry.provider}`}
      icon={<ProviderGlyph provider={row.entry.provider} baseURL={row.entry.baseURL} icon={row.icon} size={24} />}
      title={row.entry.displayName}
      description={description(row, t)}
      badge={row.entry.declared === true ? <Tag>{t('customTag')}</Tag> : undefined}
      actions={(
        <span className={styles['rowActions']}>
          {status}
          {props.onTest === undefined
            ? null
            : (
              <Button
                size="sm"
                aria-label={providerCopy(t('testProvider'), identity)}
                disabled={props.testDisabled}
                onClick={props.onTest}
              >
                {t('test')}
              </Button>
            )}
          <Button
            size="sm"
            aria-label={providerCopy(t('editProvider'), identity)}
            aria-expanded={props.editOpen}
            disabled={props.editDisabled}
            onClick={props.onEdit}
          >
            {t('edit')}
          </Button>
          <OverflowMenu
            label={providerCopy(t('moreActions'), identity)}
            disabled={props.menuDisabled}
            items={[
              { id: 'duplicate', label: t('duplicate'), disabled: props.onDuplicate === undefined },
              ...props.onRemove === undefined
                ? []
                : [{
                  id: 'remove',
                  label: t('remove'),
                  danger: true,
                  confirm: {
                    title: providerCopy(t('deleteTitle'), identity),
                    description: providerCopy(t(props.removesKey ? 'deleteUndoableWithKey' : 'deleteUndoable'), identity),
                    confirmLabel: t('deleteConfirm'),
                    cancelLabel: t('cancel'),
                    closeLabel: t('close'),
                  },
                }],
            ]}
            onSelect={(id) => {
              if (id === 'duplicate') props.onDuplicate?.()
              else props.onRemove?.()
            }}
          />
        </span>
      )}
    >
      {props.children}
    </SettingsCard>
  )
}
