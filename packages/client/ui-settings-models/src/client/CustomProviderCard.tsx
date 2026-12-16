/**
 * Step 2 of Add provider for "Other (OpenAI/Anthropic-compatible)": declares a
 * provider pi-ai does not ship — an OpenAI-compatible gateway, a self-hosted
 * server, or a provider newer than the installed catalog.
 *
 * This is a create, not an edit, which is why it is its own form rather than
 * the provider editor with extra fields: the route id is being *chosen* here,
 * and the settings address does not exist until it is. The id follows the
 * typed name until the user edits it, and an id that is taken, malformed, or
 * `combo` (the virtual route of model combos) is refused before saving. The
 * protocol is guessed from the base URL until the user picks one.
 *
 * Connect writes the whole profile at `providers.<route>` in one
 * `settings.mutate`, and the key travels separately through `credentials/set`
 * under the reference the profile records. When the user listed no models by
 * hand, Connect first asks the endpoint for its models with the typed key; a
 * listing refused with 401, 404, or 405 is asked once more with the other
 * protocol, and the protocol that lists models is the one saved.
 *
 * There is deliberately no reasoning-effort control, here or on the editor
 * card: effort is a per-MODEL capability, and the models under one provider
 * disagree about it, so a provider-scoped control can only be set to a value
 * some of them reject. The composer's model picker offers each model its own
 * levels instead.
 */

import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { JsonValue } from '@squidharness/squid-util-values'
import { apiKeyFailure } from './apiKey.ts'
import { EditorFooter } from './EditorFooter.tsx'
import { validateDeepSeekModels } from './DeepSeekModelsEditor.tsx'
import { adopt, ModelListEditor } from './ModelListEditor.tsx'
import type { ModelDraft } from './ModelListEditor.tsx'
import { deriveKeyRef } from './store.ts'
import { protocolLabel } from './protocol-label.ts'
import type { ModelsOperations } from './operations.ts'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

/** The settings namespace a hand-declared provider is written into. */
const NS = 'llm-pi-ai'

/**
 * A route id usable as a settings key AND as the stem of a credential name.
 * The leading letter is the second half of that: `deriveKeyRef` uppercases the
 * id and replaces every non-alphanumeric run with `_`, and a credential
 * reference is a POSIX shell identifier, which cannot start with a digit. A
 * digit-leading id passes every check this card makes and then fails at the
 * credential seam with a raw regular expression the user cannot act on.
 */
const ROUTE_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

/** The route of model combos, which no provider may take. */
const RESERVED_ROUTE = 'combo'

/** Listing statuses that suggest the endpoint speaks the other protocol. */
const OTHER_PROTOCOL_STATUSES: ReadonlySet<number> = new Set([401, 404, 405])

const ANTHROPIC = 'anthropic-messages'
const OPENAI = 'openai-completions'

/**
 * The route id a typed name suggests: lowercase, words joined by dashes, and
 * a leading letter.
 * @param name - the provider name as typed.
 * @returns the suggested id; empty when the name has no letter or digit.
 */
export function routeFromName(name: string): string {
  const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (slug.length === 0) return ''
  return /^[a-z]/.test(slug) ? slug : `p-${slug}`
}

/**
 * The protocol a base URL suggests: Anthropic Messages when its path ends in
 * `/anthropic` or its host serves Anthropic's API, else OpenAI Chat Completions.
 * @param baseURL - the endpoint as typed.
 * @returns the suggested protocol identifier.
 */
export function guessProtocol(baseURL: string): string {
  if (!URL.canParse(baseURL)) return OPENAI
  const url = new URL(baseURL)
  const host = url.hostname.toLowerCase()
  const anthropicHost = host === 'anthropic.com' || host.endsWith('.anthropic.com')
  return anthropicHost || /\/anthropic\/?$/i.test(url.pathname) ? ANTHROPIC : OPENAI
}

function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/** Props of {@link CustomProviderCard}. */
export interface CustomProviderCardProps {
  /** Route ids already declared, so the card refuses to shadow one. */
  taken: readonly string[]
  /** Wire protocols the adapter can serve, in the order it reports them. */
  protocols: readonly string[]
  /**
   * Revision of the `llm-pi-ai` user section this card opened at, sent with
   * the create so a route another tab declared meanwhile is a refusal rather
   * than a silent overwrite of its whole profile.
   */
  revision: number
  /** The Host operations this card writes and interrogates through. */
  operations: ModelsOperations
  /** Section copy. */
  t: (key: keyof typeof en) => string
  /** Disable writes (read-only settings provider). */
  readOnly: boolean
  /** Close the card; `changed` reports whether a provider was created. */
  onClose: (changed: boolean) => void
  /**
   * Called once per change with whether the create or the list's endpoint
   * interrogation is in flight, so the owner can hold its surface still.
   */
  onBusyChange?: (busy: boolean) => void
  /** Values the form opens with, such as a duplicated provider's name, endpoint, and protocol. */
  initial?: { displayName?: string; baseURL?: string; protocol?: string } | undefined
}

/**
 * Render the custom-provider creation card.
 * @param props - existing routes, protocol choices, wire faces, and copy.
 * @returns the creation card.
 */
export function CustomProviderCard(props: CustomProviderCardProps): ReactNode {
  const { taken, protocols, operations, t, onBusyChange } = props
  // The write is checked against the revision on which this draft was opened.
  const [openedAt] = useState(() => props.revision)
  const initial = props.initial
  const [displayName, setDisplayName] = useState(initial?.displayName ?? '')
  /** The id the user typed; undefined while it follows the name. */
  const [typedRoute, setTypedRoute] = useState<string | undefined>(undefined)
  const route = typedRoute ?? routeFromName(displayName)
  const [baseURL, setBaseURL] = useState(initial?.baseURL ?? '')
  /** The protocol the user picked; undefined while it follows the URL. */
  const [pickedProtocol, setPickedProtocol] = useState<string | undefined>(
    initial?.protocol !== undefined && protocols.includes(initial.protocol) ? initial.protocol : undefined,
  )
  const guessed = guessProtocol(baseURL.trim())
  const protocol = pickedProtocol ?? (protocols.includes(guessed) ? guessed : protocols[0] ?? '')
  const [keyDraft, setKeyDraft] = useState('')
  const [models, setModels] = useState<readonly ModelDraft[]>([])
  const [busy, setBusy] = useState(false)
  const [listBusy, setListBusy] = useState(false)
  useEffect(() => { onBusyChange?.(busy || listBusy) }, [busy, listBusy, onBusyChange])
  const [failure, setFailure] = useState<string | undefined>(undefined)
  /**
   * The profile write landed. Only the key write can still be outstanding, so
   * the fields that describe the provider are settled and the retry path is
   * the credential alone.
   */
  const [committed, setCommitted] = useState(false)
  const disabled = props.readOnly || busy
  /** Everything but the key stops being editable once the provider exists. */
  const profileDisabled = disabled || committed

  const routeInvalid = route.length > 0 && !ROUTE_PATTERN.test(route)
  const routeTaken = taken.includes(route) || route === RESERVED_ROUTE
  const normalizedBaseURL = baseURL.trim()
  const baseUrlInvalid = baseURL.length > 0 && !isHttpUrl(normalizedBaseURL)
  // Rows are checked by the same per-row validator the editor cards use, so a
  // bad row is named by its position here too. Capacities have route-level
  // fallbacks; what a route cannot default is at least one model.
  const modelFailure = validateDeepSeekModels(models)
  const keyFailure = apiKeyFailure(keyDraft)
  // The typed key with paste whitespace removed. A blank field yields an empty
  // string, which the create path reads as "no key supplied" — a route may
  // legitimately authenticate through the provider's own ambient discovery.
  const keyValue = keyDraft.trim()
  const ready = route.length > 0 && !routeInvalid && !routeTaken
    && normalizedBaseURL.length > 0 && !baseUrlInvalid && modelFailure === undefined
    && keyFailure === undefined
  // The one blocked gate worth a line under the form. A satisfied card says
  // nothing at all rather than printing an empty paragraph.
  const hint = failure !== undefined || ready
    // The key field prints its own failure directly beneath itself, so a card
    // blocked only by the key stays silent here rather than answering with the
    // next unmet gate — which is satisfied, and reads as a second, false fault.
    || keyFailure !== undefined
    // Same for the route id, and it must be tested rather than assumed: the
    // fallback arm below reads "no models yet", so an unmet route gate would
    // fall through to it and contradict the filled-in list right above.
    || route.length === 0 || routeInvalid || routeTaken || baseUrlInvalid
    ? undefined
    : normalizedBaseURL.length === 0
      ? t('customNeedsBaseUrl')
      : rowHint(modelFailure)

  /**
   * The line naming a hand-listed row to fix. Every other gate is excluded
   * before the hint reaches it, so a blocked card here has such a row.
   */
  function rowHint(failure: typeof modelFailure): string | undefined {
    /* v8 ignore next -- the gates above leave only a row failure here */
    if (failure === undefined) return undefined
    return `${t('model')} ${String(failure.index + 1)}: ${t(failure.key)}`
  }

  /**
   * The models and protocol to save: the hand-listed rows as they are, else
   * the endpoint's own listing, asked once more with the other protocol when
   * the first answer suggests the endpoint speaks it.
   */
  const listModels = async (): Promise<{ api: string; models: readonly ModelDraft[] } | string> => {
    if (models.length > 0) return { api: protocol, models }
    const ask = (api: string) => operations.discoverModels(NS, {
      baseURL: normalizedBaseURL,
      api,
      ...keyValue.length === 0 ? {} : { apiKey: keyValue },
    })
    let api = protocol
    let listed = await ask(api)
    const other = api === ANTHROPIC ? OPENAI : ANTHROPIC
    if (listed.kind === 'refused' && listed.status !== undefined && OTHER_PROTOCOL_STATUSES.has(listed.status)
      && protocols.includes(other)) {
      const retried = await ask(other)
      if (retried.kind === 'found') {
        api = other
        listed = retried
      }
    }
    if (listed.kind === 'refused') return listed.message
    if (listed.models.length === 0) return t('fetchEmpty')
    return { api, models: listed.models.map(adopt) }
  }

  /** Perform the create, returning a failure message or undefined. */
  const createOnce = async (): Promise<string | undefined> => {
    const keyRef = deriveKeyRef(route)
    const storesKey = keyValue.length > 0
    if (!committed) {
      const listing = await listModels()
      if (typeof listing === 'string') return listing
      if (listing.api !== protocol) setPickedProtocol(listing.api)
      const profile = {
        ...displayName.length === 0 ? {} : { displayName },
        // The profile names the conventional reference only when this card is
        // about to store a key, matching the editor: a route declared with the
        // key left blank keeps its provider-native auth path (a credential
        // chain, ADC) instead of resolving a reference nothing ever sets.
        ...storesKey ? { apiKeyEnv: keyRef } : {},
        api: listing.api,
        baseURL: normalizedBaseURL,
        models: listing.models.map(model => ({ ...model })),
      }
      // `taken` is a snapshot too, so the id check alone cannot see a route
      // declared after this card opened; the revision makes that race a
      // `settings-conflict` instead of a write over the other profile.
      const written = await operations.writeSettings(
        NS,
        [{ op: 'set', path: ['providers', route], value: profile as JsonValue }],
        openedAt,
      )
      if (written.kind !== 'written') {
        return written.kind === 'conflict' ? t('conflict') : written.message
      }
      // The provider now exists. A retry after the key write below fails must
      // not re-run this mutate: the revision it holds is the one this write
      // just superseded, so the Host would answer `settings-conflict` and the
      // key could never be stored from this card at all.
      setCommitted(true)
    }
    if (storesKey) {
      const stored = await operations.storeCredential(keyRef, keyValue)
      // The profile landed; saying the key did not is the only honest report,
      // and the retry above now goes straight back to this write.
      if (stored !== undefined) return stored
    }
    return undefined
  }

  const create = async (): Promise<void> => {
    setBusy(true)
    setFailure(undefined)
    try {
      const outcome = await createOnce()
      if (outcome !== undefined) {
        setFailure(outcome)
        return
      }
      props.onClose(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles['editor']}>
      <div className={styles['field']}>
        <span className={styles['fieldLabel']}>{t('customDisplayName')}</span>
        <input
          className={styles['input']}
          type="text"
          value={displayName}
          placeholder={t('customDisplayNamePlaceholder')}
          aria-label={t('customDisplayName')}
          disabled={profileDisabled}
          onChange={(event) => { setDisplayName(event.target.value) }}
        />
      </div>
      <div className={styles['field']}>
        <span className={styles['fieldLabel']}>{t('customRoute')}</span>
        <input
          className={styles['input']}
          type="text"
          value={route}
          placeholder="acme-gateway"
          aria-label={t('customRoute')}
          disabled={profileDisabled}
          onChange={(event) => { setTypedRoute(event.target.value) }}
        />
      </div>
      {/* A rejected id reads as a fault, not as guidance — the same split the
          key field below already makes between its failure and its hint. */}
      {routeInvalid || routeTaken
        ? (
          <p className={styles['error']}>
            {t(routeInvalid ? 'customRouteInvalid' : route === RESERVED_ROUTE ? 'customRouteReserved' : 'customRouteTaken')}
          </p>
        )
        : <p className={styles['advancedHint']}>{t('customRouteHint')}</p>}
      <div className={styles['field']}>
        <span className={styles['fieldLabel']}>{t('baseUrl')}</span>
        <input
          className={styles['input']}
          type="text"
          value={baseURL}
          placeholder={t(protocol === 'anthropic-messages'
            ? 'customAnthropicBaseUrlPlaceholder'
            : 'customBaseUrlPlaceholder')}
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
          onChange={(event) => { setPickedProtocol(event.target.value) }}
        >
          {protocols.map(choice => <option key={choice} value={choice}>{protocolLabel(t, choice)}</option>)}
        </select>
      </div>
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
        {/* A create card has no stored key to keep, so the blank case says
            what a blank field means here instead: this route may authenticate
            through the provider's own ambient discovery or OAuth. */}
        {keyFailure === undefined
          ? null
          : <p className={styles['error']}>{t(keyFailure === 'keyBlank' ? 'keyBlankNew' : keyFailure)}</p>}
      </div>
      <ModelListEditor
        models={models}
        onChange={setModels}
        probe={{
          settingsNs: NS,
          baseURL: normalizedBaseURL,
          api: protocol,
          ...keyValue.length === 0 ? {} : { apiKey: keyValue },
        }}
        probeBlocked={baseUrlInvalid
          ? 'customBaseUrlInvalid'
          : keyFailure === 'keyBlank' ? 'keyBlankNew' : keyFailure}
        operations={operations}
        t={t}
        disabled={profileDisabled}
        onBusyChange={setListBusy}
      />
      {failure !== undefined ? <p className={styles['error']}>{failure}</p> : null}
      {/* Only the gates with something to say render; the route-id gate has its
          own field-level hint, so its blocked state would print an empty line. */}
      {hint === undefined ? null : <p className={styles['advancedHint']}>{hint}</p>}
      <EditorFooter
        t={t}
        busy={busy}
        submitDisabled={disabled || !ready}
        submitLabelKey="connect"
        submitBusyLabelKey="connecting"
        onCancel={() => { props.onClose(committed) }}
        onSubmit={() => { void create() }}
      />
    </div>
  )
}
