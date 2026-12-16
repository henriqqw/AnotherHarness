/**
 * Add provider, in two steps. Step 1 is a grid of the known providers not yet
 * configured, each with its glyph and display name, plus "Other
 * (OpenAI/Anthropic-compatible)". Step 2 for a known provider shows its base
 * URL and protocol, filled in from its directory entry, over the provider
 * editor, whose Connect stores the key; the page then checks the provider
 * once, because a catalog provider's model listing answers from the catalog
 * without contacting it. Step 2 for Other is the custom-provider form, whose
 * Connect fetches the models.
 */

import type { ReactNode } from 'react'
import { Button, IconPlusOutlineRegular, ProviderGlyph, SettingsCard } from '@squidharness/squid-client-ui-primitives'
import type { SettingsNamespaceView } from '@squidharness/squid-api-remotes/client'
import { CustomProviderCard } from './CustomProviderCard.tsx'
import type { CustomProviderCardProps } from './CustomProviderCard.tsx'
import { ProviderEditor } from './ProviderEditor.tsx'
import { protocolLabel } from './protocol-label.ts'
import type { ModelsOperations } from './operations.ts'
import type { SettingsSchemaOperations } from './schema-operations.ts'
import type { ProviderRow } from './store.ts'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Where the add card stands. */
export type AddStep =
  /** The provider grid. */
  | { readonly step: 'pick' }
  /** A known provider's key form. */
  | { readonly step: 'known'; readonly provider: string }
  /** The compatible-provider form, optionally prefilled by Duplicate. */
  | { readonly step: 'other'; readonly initial?: CustomProviderCardProps['initial'] }

/** A known provider the grid offers, with the namespace that takes its write. */
export interface AddableProvider {
  readonly row: ProviderRow
  readonly namespace: SettingsNamespaceView
}

/** Props of {@link AddProvider}. */
export interface AddProviderProps {
  /** Where the card stands. */
  step: AddStep
  /** Move to another step. */
  onStep: (step: AddStep) => void
  /** Known providers not yet configured. */
  addable: readonly AddableProvider[]
  /**
   * The current row of a picked provider, configured or not: a Connect that
   * stored the profile but not the key keeps its draft open for the retry.
   */
  lookup: (provider: string) => AddableProvider | undefined
  /** The pi-ai namespace, when mounted; Other declares its routes there. */
  piAi: SettingsNamespaceView | undefined
  /** Protocols a compatible provider may speak. */
  protocols: readonly string[]
  /** Route ids already declared. */
  taken: readonly string[]
  schema: SettingsSchemaOperations
  operations: ModelsOperations
  t: (key: keyof typeof en) => string
  readOnly: boolean
  /** Close the card; `connected` names the route a Connect saved. */
  onClose: (connected: string | undefined) => void
  /** Whether a write or an interrogation is in flight. */
  onBusyChange: (busy: boolean) => void
  /** The provider-card extension seat for a known provider's draft. */
  renderSeat: (row: ProviderRow) => ReactNode
}

/**
 * Render the add card at its current step.
 * @param props - the step, the offered providers, the operations, and the copy.
 * @returns the add card.
 */
export function AddProvider(props: AddProviderProps): ReactNode {
  const { step, t } = props
  const back = (
    <Button size="sm" onClick={() => { props.onStep({ step: 'pick' }) }}>{t('back')}</Button>
  )
  if (step.step === 'known') {
    const picked = props.lookup(step.provider)
    // A refresh can withdraw the row mid-draft; the grid is the only honest place left.
    if (picked === undefined) return <AddProvider {...props} step={{ step: 'pick' }} />
    const { row, namespace } = picked
    const api = row.entry.api
    return (
      <SettingsCard
        anchor="add-provider"
        icon={<ProviderGlyph provider={row.entry.provider} baseURL={row.entry.baseURL} size={28} />}
        title={row.entry.displayName}
        description={t('addKnownDescription')}
        actions={back}
      >
        <dl className={styles['addSummary']}>
          <dt>{t('baseUrl')}</dt>
          <dd>{row.entry.baseURL ?? t('baseUrlDefault')}</dd>
          <dt>{t('customApi')}</dt>
          <dd>{api === undefined ? t('protocolUnknown') : protocolLabel(t, api)}</dd>
        </dl>
        <ProviderEditor
          key={row.entry.provider}
          provider={row.entry.provider}
          displayName={row.entry.displayName}
          hideTitle
          declared={row.entry.declared === true}
          namespace={namespace}
          schema={props.schema}
          settingsPath={row.entry.settingsPath}
          operations={props.operations}
          t={t}
          readOnly={props.readOnly}
          defaultBaseURL={row.entry.baseURL}
          submitLabelKey="connect"
          submitBusyLabelKey="connecting"
          onClose={(changed) => { props.onClose(changed ? row.entry.provider : undefined) }}
          onBusyChange={props.onBusyChange}
        />
        {props.renderSeat(row)}
      </SettingsCard>
    )
  }
  if (step.step === 'other' && props.piAi !== undefined) {
    return (
      <SettingsCard anchor="add-provider" title={t('addOther')} description={t('addOtherStepDescription')} actions={back}>
        <CustomProviderCard
          taken={props.taken}
          protocols={props.protocols}
          revision={props.piAi.revision}
          operations={props.operations}
          t={t}
          readOnly={props.readOnly}
          initial={step.initial}
          onClose={(changed) => { props.onClose(changed ? '' : undefined) }}
          onBusyChange={props.onBusyChange}
        />
      </SettingsCard>
    )
  }
  const otherOffered = props.piAi !== undefined && props.protocols.length > 0
  return (
    <SettingsCard
      anchor="add-provider"
      title={t('addTitle')}
      description={t('addPickDescription')}
      actions={<Button size="sm" onClick={() => { props.onClose(undefined) }}>{t('cancel')}</Button>}
    >
      <ul className={styles['providerGrid']} aria-label={t('addTitle')}>
        {props.addable.map(({ row }) => (
          <li key={row.entry.provider}>
            <button
              type="button"
              className={styles['providerTile']}
              disabled={props.readOnly}
              onClick={() => { props.onStep({ step: 'known', provider: row.entry.provider }) }}
            >
              <ProviderGlyph provider={row.entry.provider} baseURL={row.entry.baseURL} size={24} />
              <span className={styles['providerTileName']}>{row.entry.displayName}</span>
            </button>
          </li>
        ))}
        {otherOffered
          ? (
            <li>
              <button
                type="button"
                className={styles['providerTile']}
                disabled={props.readOnly}
                onClick={() => { props.onStep({ step: 'other' }) }}
              >
                <IconPlusOutlineRegular size={24} />
                <span className={styles['providerTileName']}>{t('addOther')}</span>
              </button>
            </li>
          )
          : null}
      </ul>
    </SettingsCard>
  )
}
