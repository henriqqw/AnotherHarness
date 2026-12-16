/**
 * Step 2 of Add provider for "Other": a provider pi-ai does not ship, such
 * as a relay, a self-hosted server, or any OpenAI- or Anthropic-compatible
 * endpoint. The user names it, and the route id follows the name until the
 * user edits the id; the protocol follows the URL until the user picks one.
 *
 * Connect confirms the protocol by listing the endpoint's models with the
 * typed key. A 401, 404, or 405 retries once with the other protocol and
 * adopts the one that lists models. Then one `settings.mutate` sets the
 * whole profile at `providers.<route>` with the listed models, and the key
 * is stored through `credentials/set` under the reference the profile
 * records. Nothing is written when the listing fails.
 */

import { useState } from 'react'
import type { ReactNode } from 'react'
import type { JsonValue } from '@anotherharness/ah-util-values'
import { apiKeyFailure } from './apiKey.ts'
import { EditorFooter } from './EditorFooter.tsx'
import { adopt } from './ModelListEditor.tsx'
import { deriveKeyRef } from './store.ts'
import { protocolLabel } from './protocol-label.ts'
import type { ModelDiscoveryOutcome, ModelsOperations } from './operations.ts'
import type { ProviderIdentity } from './provider-targets.ts'
import type { ModelsKey } from './locales.ts'
import styles from './ModelsSection.module.css'

/** The settings namespace a hand-declared provider is written into. */
const NS = 'llm-pi-ai'

/**
 * A route id usable as a settings key and as the stem of a credential name:
 * `deriveKeyRef` uppercases it into a POSIX shell identifier, which cannot
 * start with a digit.
 */
const ROUTE_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u

/** The virtual route of llm/0003 combos; no provider may take its id. */
const RESERVED_ROUTES: ReadonlySet<string> = new Set(['combo'])

/** Listing statuses that mean the endpoint may speak the other protocol. */
const RETRY_STATUSES: ReadonlySet<number> = new Set([401, 404, 405])

/** The two protocols the URL heuristic chooses between. */
const ANTHROPIC = 'anthropic-messages'
const OPENAI = 'openai-completions'

/**
 * Derive a route id from a provider name: lowercase letters and digits,
 * separated by single dashes, starting with a letter.
 * @param name - the provider name as typed.
 * @returns the derived id; empty when the name holds no letter.
 */
export function routeSlug(name: string): string {
  return name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^[^a-z]+/u, '')
    .replace(/-+$/u, '')
    .slice(0, 64)
    .replace(/-+$/u, '')
}

/**
 * Guess an endpoint's protocol from its URL: Anthropic Messages when the path
 * ends in `/anthropic` or the host serves Anthropic's API, OpenAI Chat
 * Completions otherwise.
 * @param url - the base URL as typed.
 * @returns the guessed protocol identifier.
 */
export function guessProtocol(url: string): string {
  if (!URL.canParse(url.trim())) return OPENAI
  const parsed = new URL(url.trim())
  const host = parsed.hostname.toLowerCase()
  const anthropicHost = host === 'anthropic.com' || host.endsWith('.anthropic.com')
  return anthropicHost || /\/anthropic\/?$/u.test(parsed.pathname) ? ANTHROPIC : OPENAI
}

/**
 * The protocol Connect retries with after a 401, 404, or 405.
 * @param protocol - the protocol that was refused.
 * @returns the other of the two guessed protocols, or undefined for any other protocol.
 */
export function otherProtocol(protocol: string): string | undefined {
  if (protocol === ANTHROPIC) return OPENAI
  if (protocol === OPENAI) return ANTHROPIC
  return undefined
}

function isHttpUrl(value: string): boolean {
  if (!URL.canParse(value)) return false
  const protocol = new URL(value).protocol
  return protocol === 'http:' || protocol === 'https:'
}

/** Values Duplicate carries into the form. */
export interface OtherProviderPrefill {
  /** Provider name. */
  name: string
  /** Base URL. */
  baseURL?: string | undefined
  /** Protocol identifier. */
  api?: string | undefined
}

/** Props of {@link OtherProviderForm}. */
export interface OtherProviderFormProps {
  /** Route ids already declared, so the form refuses to shadow one. */
  taken: readonly string[]
  /** Wire protocols the adapter can serve. */
  protocols: readonly string[]
  /** Revision of the `llm-pi-ai` user section the form opened at; the create is fenced on it. */
  revision: number
  /** Values to start from, as Duplicate supplies them. */
  prefill?: OtherProviderPrefill | undefined
  /** The Host operations the form writes and interrogates through. */
  operations: ModelsOperations
  /** Section copy. */
  t: (key: ModelsKey) => string
  /** Disable writes (read-only settings provider). */
  readOnly: boolean
  /** Leave the form once the provider was saved, naming it. */
  onClose: (created: ProviderIdentity) => void
  /** Go back to the provider grid. */
  onBack: () => void
}

/**
 * Render the "Other" step of Add provider.
 * @param props - existing routes, protocol choices, wire faces, and copy.
 * @returns the form.
 */
export function OtherProviderForm(props: OtherProviderFormProps): ReactNode {
  const { taken, protocols, operations, t, prefill } = props
  const [openedAt] = useState(() => props.revision)
  const [name, setName] = useState(prefill?.name ?? '')
  const [routeDraft, setRouteDraft] = useState<string | undefined>(undefined)
  const [baseURL, setBaseURL] = useState(prefill?.baseURL ?? '')
  const [picked, setPicked] = useState<string | undefined>(prefill?.api)
  const [keyDraft, setKeyDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | undefined>(undefined)
  /** The profile write landed; only the key write can still be outstanding. */
  const [committed, setCommitted] = useState(false)

  const route = routeDraft ?? routeSlug(name)
  const normalizedBaseURL = baseURL.trim()
  const guessed = guessProtocol(normalizedBaseURL)
  const fallbackProtocol = protocols.includes(guessed) ? guessed : protocols[0] ?? guessed
  const protocol = picked !== undefined && protocols.includes(picked) ? picked : fallbackProtocol
  const routeIssue: ModelsKey | undefined = route.length === 0
    ? undefined
    : !ROUTE_PATTERN.test(route) ? 'customRouteInvalid'
      : RESERVED_ROUTES.has(route) ? 'customRouteReserved'
        : taken.includes(route) ? 'customRouteTaken' : undefined
  const baseUrlInvalid = normalizedBaseURL.length > 0 && !isHttpUrl(normalizedBaseURL)
  const keyFailure = apiKeyFailure(keyDraft)
  const keyValue = keyDraft.trim()
  const disabled = props.readOnly || busy
  const profileDisabled = disabled || committed
  const ready = route.length > 0 && routeIssue === undefined && normalizedBaseURL.length > 0 && !baseUrlInvalid
    && keyFailure === undefined

  const discover = (api: string): Promise<ModelDiscoveryOutcome> => operations.discoverModels(NS, {
    baseURL: normalizedBaseURL,
    api,
    ...keyValue.length === 0 ? {} : { apiKey: keyValue },
  })

  const connectOnce = async (): Promise<string | undefined> => {
    const keyRef = deriveKeyRef(route)
    const storesKey = keyValue.length > 0
    if (!committed) {
      let api = protocol
      let listed = await discover(api)
      const retry = listed.kind === 'refused' && listed.status !== undefined && RETRY_STATUSES.has(listed.status)
        ? otherProtocol(api)
        : undefined
      if (retry !== undefined && protocols.includes(retry)) {
        const second = await discover(retry)
        if (second.kind === 'found') {
          api = retry
          listed = second
          setPicked(retry)
        }
      }
      if (listed.kind === 'refused') return listed.message
      if (listed.models.length === 0) return t('otherNoModels')
      const trimmedName = name.trim()
      const profile = {
        ...trimmedName.length === 0 || trimmedName === route ? {} : { displayName: trimmedName },
        ...storesKey ? { apiKeyEnv: keyRef } : {},
        api,
        baseURL: normalizedBaseURL,
        models: listed.models.map(adopt),
      }
      const written = await operations.writeSettings(
        NS,
        [{ op: 'set', path: ['providers', route], value: profile as JsonValue }],
        openedAt,
      )
      if (written.kind !== 'written') return written.kind === 'conflict' ? t('conflict') : written.message
      setCommitted(true)
    }
    if (storesKey) {
      const stored = await operations.storeCredential(keyRef, keyValue)
      if (stored !== undefined) return stored
    }
    return undefined
  }

  const identity = (): ProviderIdentity => {
    const trimmedName = name.trim()
    return { provider: route, displayName: trimmedName.length === 0 ? route : trimmedName }
  }

  const connect = async (): Promise<void> => {
    setBusy(true)
    setFailure(undefined)
    try {
      const outcome = await connectOnce()
      if (outcome !== undefined) {
        setFailure(outcome)
        return
      }
      props.onClose(identity())
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles['editor']}>
      <div className={styles['field']}>
        <span className={styles['fieldLabel']}>{t('otherName')}</span>
        <input
          className={styles['input']}
          type="text"
          value={name}
          placeholder={t('otherNamePlaceholder')}
          aria-label={t('otherName')}
          disabled={profileDisabled}
          onChange={(event) => { setName(event.target.value) }}
        />
      </div>
      <div className={styles['field']}>
        <span className={styles['fieldLabel']}>{t('customRoute')}</span>
        <input
          className={styles['input']}
          type="text"
          value={route}
          aria-label={t('customRoute')}
          aria-invalid={routeIssue !== undefined}
          disabled={profileDisabled}
          onChange={(event) => { setRouteDraft(event.target.value) }}
        />
      </div>
      {routeIssue === undefined
        ? <p className={styles['advancedHint']}>{t('customRouteHint')}</p>
        : <p className={styles['error']}>{t(routeIssue)}</p>}
      <div className={styles['field']}>
        <span className={styles['fieldLabel']}>{t('baseUrl')}</span>
        <input
          className={styles['input']}
          type="text"
          value={baseURL}
          placeholder={t(protocol === ANTHROPIC ? 'customAnthropicBaseUrlPlaceholder' : 'customBaseUrlPlaceholder')}
          aria-label={t('baseUrl')}
          aria-invalid={baseUrlInvalid}
          disabled={profileDisabled}
          onChange={(event) => { setBaseURL(event.target.value) }}
        />
      </div>
      {baseUrlInvalid ? <p className={styles['error']}>{t('customBaseUrlInvalid')}</p> : null}
      <div className={styles['field']}>
        <span className={styles['fieldLabel']}>{t('customApi')}</span>
        <select
          className={`${styles['input']} ${styles['selectInput']}`}
          value={protocol}
          aria-label={t('customApi')}
          disabled={profileDisabled}
          onChange={(event) => { setPicked(event.target.value) }}
        >
          {protocols.map(choice => <option key={choice} value={choice}>{protocolLabel(t, choice)}</option>)}
        </select>
      </div>
      {picked === undefined ? <p className={styles['advancedHint']}>{t('otherProtocolGuessed')}</p> : null}
      <div className={styles['field']}>
        <span className={styles['fieldLabel']}>{t('keyInput')}</span>
        <input
          className={styles['input']}
          type="password"
          autoComplete="new-password"
          value={keyDraft}
          placeholder={t('keyPlaceholder')}
          aria-label={t('keyInput')}
          disabled={disabled}
          onChange={(event) => { setKeyDraft(event.target.value) }}
        />
        {keyFailure === undefined
          ? null
          : <p className={styles['error']}>{t(keyFailure === 'keyBlank' ? 'keyBlankNew' : keyFailure)}</p>}
      </div>
      {failure === undefined ? null : <p role="alert" className={styles['error']}>{failure}</p>}
      <EditorFooter
        t={t}
        busy={busy}
        submitDisabled={disabled || !ready}
        submitLabelKey="connect"
        submitBusyLabelKey="connecting"
        cancelLabelKey="back"
        onCancel={() => { if (committed) props.onClose(identity()); else props.onBack() }}
        onSubmit={() => { void connect() }}
      />
    </div>
  )
}
