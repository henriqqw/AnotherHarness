/**
 * One provider's card on the Models page: its glyph, display name, base URL
 * host, model count, and status glyph, then Test, Edit, and a ⋯ menu with
 * Duplicate and Remove. The status glyph shows the route's latest health check
 * when the user ran one this session, else whether its API key is stored. The
 * card renders `data-settings-row="provider:<route>"`, so a Settings search
 * result or a deep link scrolls to it.
 */

import type { ReactNode } from 'react'
import { Button, OverflowMenu, PixelSpinner, ProviderGlyph, SettingsCard } from '@squidharness/squid-client-ui-primitives'
import type { OverflowMenuItem } from '@squidharness/squid-client-ui-primitives'
import type { ProviderHealthEntry } from './health-store.ts'
import { providerCopy } from './provider-copy.ts'
import type { ProviderIdentity } from './provider-copy.ts'
import type { ProviderRow } from './store.ts'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Props of {@link ProviderCard}. */
export interface ProviderCardProps {
  /** The card's joined row. */
  row: ProviderRow
  /** Route id and name in action copy. */
  target: ProviderIdentity
  /** Stored site icon of the route's profile. */
  icon: string | undefined
  /** Models the route lists in the model catalog, once loaded. */
  modelCount: number | undefined
  /** The route's latest health fact this session. */
  health: ProviderHealthEntry | undefined
  /** Section copy. */
  t: (key: keyof typeof en) => string
  /** Whether the row's editor is open under the card. */
  open: boolean
  /** Whether Edit is unavailable (the page is refreshing). */
  editDisabled: boolean
  /** Whether Remove and Duplicate are unavailable (read-only settings or refreshing). */
  writeDisabled: boolean
  /** Whether the route can be duplicated as a new compatible provider. */
  duplicable: boolean
  /** Toggle the row's editor. */
  onEdit: () => void
  /** Check the route's key and endpoint now. */
  onTest: () => void
  /** Open Add provider with this route's endpoint filled in. */
  onDuplicate: () => void
  /** Remove the route after the menu's confirm step. */
  onRemove: () => void
  /** The editor, diagnostics, and extension seat under the card header. */
  children?: ReactNode
}

/** The host of a base URL, or undefined when it does not parse. */
function hostOf(baseURL: string | undefined): string | undefined {
  return baseURL !== undefined && URL.canParse(baseURL) ? new URL(baseURL).host : undefined
}

/** The localized health text and dot tone of one fact. */
/**
 * Terminal status glyph of each tone (specs/client/0005 AC-13): `•` usable,
 * `!` needs the user, `×` failed; a running check is the braille spinner.
 */
const TONE_GLYPHS: Readonly<Record<string, string>> = {
  good: '•', configured: '•', neutral: '•', warn: '!', missing: '!', bad: '×',
}

function healthCopy(entry: ProviderHealthEntry, t: ProviderCardProps['t']): { label: string; tone: string } {
  if (entry.status === 'checking') return { label: t('healthChecking'), tone: 'checking' }
  if (entry.status === 'failed') return { label: t('healthFailed'), tone: 'bad' }
  const result = entry.check.result
  switch (result.kind) {
    case 'ok':
      return result.keyVerified
        ? { label: t('healthOk').replace('{latency}', String(Math.round(result.latencyMs))), tone: 'good' }
        : { label: t('healthOkUnverified'), tone: 'warn' }
    case 'auth':
      return { label: t(result.status === undefined ? 'healthAuthMissing' : 'healthAuth'), tone: 'bad' }
    case 'rate-limited':
      return { label: t('healthRateLimited'), tone: 'warn' }
    case 'unreachable':
      return { label: t(result.timedOut ? 'healthTimedOut' : 'healthUnreachable'), tone: 'bad' }
    case 'unverifiable':
      return { label: t('healthUnverifiable'), tone: 'neutral' }
    case 'error':
      return { label: t('healthError').replace('{status}', String(result.status)), tone: 'bad' }
  }
}

/**
 * The card description: the endpoint host and the model count, each when known.
 * @param baseURL - the route's endpoint.
 * @param modelCount - the models it lists.
 * @param t - section copy.
 * @returns the line, or undefined when neither is known.
 */
export function providerDescription(
  baseURL: string | undefined,
  modelCount: number | undefined,
  t: ProviderCardProps['t'],
): string | undefined {
  const parts = [
    hostOf(baseURL),
    modelCount === undefined ? undefined : modelCount === 1 ? t('modelCountOne') : t('modelCount').replace('{count}', String(modelCount)),
  ].filter((part): part is string => part !== undefined)
  return parts.length === 0 ? undefined : parts.join(' · ')
}

/**
 * Render one provider card.
 * @param props - the row, its facts, its actions, and its body.
 * @returns the card.
 */
export function ProviderCard(props: ProviderCardProps): ReactNode {
  const { row, target, t, health } = props
  const credentialConfigured = row.credential?.configured === true
  const credentialMissing = !credentialConfigured && row.apiKeyEnv !== undefined && row.credential?.configured === false
  const dot = health === undefined
    ? credentialConfigured
      ? { label: t('credentialConfigured'), tone: 'configured' }
      : credentialMissing ? { label: t('credentialMissing'), tone: 'missing' } : undefined
    : healthCopy(health, t)
  const items: OverflowMenuItem[] = [
    ...props.duplicable ? [{ id: 'duplicate', label: t('duplicate') }] : [],
    ...row.removable
      ? [{
        id: 'remove',
        label: t('remove'),
        danger: true,
        confirm: {
          title: providerCopy(t('deleteTitle'), target),
          description: providerCopy(row.apiKeyEnv !== undefined && row.credential?.configured === true
            ? t('deleteDescriptionWithCredential')
            : t('deleteDescription'), target),
          confirmLabel: t('deleteConfirm'),
          cancelLabel: t('cancel'),
          closeLabel: t('close'),
        },
      }]
      : [],
  ]
  return (
    <SettingsCard
      anchor={`provider:${row.entry.provider}`}
      icon={<ProviderGlyph provider={row.entry.provider} baseURL={row.entry.baseURL} icon={props.icon} size={28} />}
      title={row.entry.displayName}
      description={providerDescription(row.entry.baseURL, props.modelCount, t)}
      // Only the adapter can tell a hand-declared route from a shipped one it
      // also has a stored profile for, so the badge follows its answer.
      badge={row.entry.declared === true ? <span className={styles['rowTag']}>{t('customTag')}</span> : undefined}
      actions={(
        <>
          {dot === undefined
            ? null
            : (
              <span
                className={styles['statusGlyph']}
                data-tone={dot.tone}
                data-glyph={TONE_GLYPHS[dot.tone]}
                role="img"
                aria-label={dot.label}
                title={dot.label}
              >
                {dot.tone === 'checking' ? <PixelSpinner /> : null}
              </span>
            )}
          <Button
            size="sm"
            aria-label={providerCopy(t('testProvider'), target)}
            disabled={!row.entry.active || health?.status === 'checking'}
            onClick={props.onTest}
          >
            {health?.status === 'checking' ? t('testing') : t('test')}
          </Button>
          <Button
            size="sm"
            aria-label={providerCopy(t('editProvider'), target)}
            aria-expanded={props.open}
            disabled={props.editDisabled}
            onClick={props.onEdit}
          >
            {t('edit')}
          </Button>
          {items.length === 0
            ? null
            : (
              <OverflowMenu
                label={providerCopy(t('moreActions'), target)}
                items={items}
                disabled={props.writeDisabled}
                onSelect={(id) => {
                  if (id === 'duplicate') props.onDuplicate()
                  else props.onRemove()
                }}
              />
            )}
        </>
      )}
    >
      {props.children}
    </SettingsCard>
  )
}
