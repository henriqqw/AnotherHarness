/**
 * Add provider, in two steps. Step 1 is a grid of the known providers the
 * page can still add, each with its glyph and display name, plus "Other".
 * Step 2 for a known provider shows the base URL and protocol its adapter
 * reports and the provider editor, whose Connect saves the profile and the
 * key. Step 2 for Other is {@link OtherProviderForm}. The page owns the step,
 * so Duplicate can open the dialog on Other with values filled in.
 */

import type { ReactNode } from 'react'
import { Modal, ProviderGlyph } from '@anotherharness/ah-client-ui-primitives'
import type { PropsRenderSlots } from '@anotherharness/ah-client-ui-slots'
import type { SettingsNamespaceView } from '@anotherharness/ah-api-remotes/client'
import { OtherProviderForm } from './OtherProviderForm.tsx'
import type { OtherProviderPrefill } from './OtherProviderForm.tsx'
import { ProviderEditor } from './ProviderEditor.tsx'
import { protocolLabel } from './protocol-label.ts'
import { keyConfiguredOf, targetOf } from './provider-targets.ts'
import type { EditorTarget, ProviderIdentity } from './provider-targets.ts'
import type { ProviderRow } from './store.ts'
import type { ModelsOperations } from './operations.ts'
import type { SettingsSchemaOperations } from './schema-operations.ts'
import type { ModelsKey } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Where the dialog stands. */
export type AddStep =
  /** The provider grid. */
  | { readonly kind: 'pick' }
  /** Step 2 for a known provider the directory lists. */
  | { readonly kind: 'known'; readonly target: EditorTarget }
  /** Step 2 for Other, optionally filled in by Duplicate. */
  | { readonly kind: 'other'; readonly prefill?: OtherProviderPrefill | undefined }

/** Props of {@link AddProviderDialog}. */
export interface AddProviderDialogProps {
  /** The current step, or undefined while the dialog is closed. */
  step: AddStep | undefined
  /** Move to another step. */
  onStep: (step: AddStep) => void
  /** Close the dialog without adding anything. */
  onClose: () => void
  /** A provider was saved; the dialog closes. */
  onConnected: (provider: ProviderIdentity) => void
  /** The page's joined provider rows. */
  rows: readonly ProviderRow[]
  /** Namespace views by ns. */
  namespaces: ReadonlyMap<string, SettingsNamespaceView>
  /** Wire protocols the pi-ai namespace declares; empty without it. */
  protocols: readonly string[]
  /** Whether the settings document accepts writes. */
  writable: boolean
  /** Settings schema and immutable path callbacks. */
  schema: SettingsSchemaOperations
  /** The Host operations the steps write through. */
  operations: ModelsOperations
  /** Section copy. */
  t: (key: ModelsKey) => string
  /** Dispatch of the provider-card extension seat. */
  renderSlot: PropsRenderSlots<'settings.models.provider-card'>['renderSlot']
}

/**
 * The known providers the grid offers: directory rows whose namespace is
 * mounted and which no layer configures yet.
 * @param rows - the page's joined rows.
 * @param namespaces - namespace views by ns.
 * @returns the addable rows in directory order.
 */
export function addableRows(
  rows: readonly ProviderRow[],
  namespaces: ReadonlyMap<string, SettingsNamespaceView>,
): ProviderRow[] {
  return rows.filter(row => !row.configured && namespaces.has(row.entry.settingsNs))
}

/**
 * Render the Add provider dialog.
 * @param props - the step, the page state, and the callbacks.
 * @returns the dialog, or nothing while closed.
 */
export function AddProviderDialog(props: AddProviderDialogProps): ReactNode {
  const { step, rows, namespaces, protocols, schema, operations, t } = props
  if (step === undefined) return null
  const piAi = namespaces.get('llm-pi-ai')
  const otherOffered = piAi !== undefined && protocols.length > 0
  const knownNamespace = step.kind === 'known' ? namespaces.get(step.target.settingsNs) : undefined
  // A step whose namespace went away mid-dialog falls back to the grid.
  const shown: AddStep = (step.kind === 'known' && knownNamespace === undefined) || (step.kind === 'other' && !otherOffered)
    ? { kind: 'pick' }
    : step

  const body = ((): ReactNode => {
    if (shown.kind === 'known' && knownNamespace !== undefined) {
      const target = shown.target
      const row = rows.find(candidate => candidate.entry.provider === target.provider)
      const api = row?.entry.api
      return (
        <div className={styles['addPanel']}>
          <dl className={styles['endpointSummary']}>
            <dt>{t('baseUrl')}</dt>
            <dd>{row?.entry.baseURL ?? t('endpointUnknown')}</dd>
            <dt>{t('customApi')}</dt>
            <dd>{api === undefined ? t('endpointUnknown') : protocolLabel(t, api)}</dd>
          </dl>
          <ProviderEditor
            key={target.provider}
            provider={target.provider}
            displayName={target.displayName}
            hideTitle
            namespace={knownNamespace}
            schema={schema}
            settingsPath={target.settingsPath}
            operations={operations}
            t={t}
            readOnly={!props.writable}
            cancelLabelKey="back"
            submitLabelKey="connect"
            submitBusyLabelKey="connecting"
            onClose={(changed) => {
              if (changed) props.onConnected(target)
              else props.onStep({ kind: 'pick' })
            }}
          />
          {row === undefined
            ? null
            : props.renderSlot(
              'settings.models.provider-card',
              { provider: row.entry, configured: row.configured, keyConfigured: keyConfiguredOf(row) },
              { entryKey: row.entry.settingsNs },
            )}
        </div>
      )
    }
    if (shown.kind === 'other' && piAi !== undefined) {
      return (
        <OtherProviderForm
          taken={rows.map(row => row.entry.provider)}
          protocols={protocols}
          revision={piAi.revision}
          prefill={shown.prefill}
          operations={operations}
          t={t}
          readOnly={!props.writable}
          onClose={props.onConnected}
          onBack={() => { props.onStep({ kind: 'pick' }) }}
        />
      )
    }
    const addable = addableRows(rows, namespaces)
    return (
      <div className={styles['addPanel']}>
        {addable.length === 0 ? <p className={styles['advancedHint']}>{t('addAllConfigured')}</p> : null}
        <ul className={styles['providerGrid']} aria-label={t('addTitle')}>
          {addable.map(row => (
            <li key={row.entry.provider}>
              <button
                type="button"
                className={styles['providerChoice']}
                disabled={!props.writable}
                onClick={() => { props.onStep({ kind: 'known', target: targetOf(row) }) }}
              >
                <ProviderGlyph provider={row.entry.provider} baseURL={row.entry.baseURL} size={20} />
                <span>{row.entry.displayName}</span>
              </button>
            </li>
          ))}
          {otherOffered
            ? (
              <li>
                <button
                  type="button"
                  className={styles['providerChoice']}
                  disabled={!props.writable}
                  onClick={() => { props.onStep({ kind: 'other' }) }}
                >
                  <span>{t('addOther')}</span>
                </button>
              </li>
            )
            : null}
        </ul>
      </div>
    )
  })()

  const title = shown.kind === 'known' ? shown.target.displayName : shown.kind === 'other' ? t('addOther') : t('addTitle')
  return (
    <Modal
      open
      onClose={props.onClose}
      title={title}
      closeLabel={t('close')}
      {...shown.kind === 'pick' ? { description: t('addPickDescription') } : {}}
      className={styles['addDialog'] as string}
    >
      {body}
    </Modal>
  )
}
