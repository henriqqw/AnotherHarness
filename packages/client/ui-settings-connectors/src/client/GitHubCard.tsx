/** The GitHub connector card: status, browser and token sign-in, sign-out, and what the agent can do once connected. */

import { useEffect, useId, useState, type ReactNode } from 'react'
import {
  Button, IconGitHubMedium, Input, PixelSpinner, SettingsCard, StateDot, writeClipboard, type StateDotState,
} from '@squidharness/squid-client-ui-primitives'
import type { TranslateNS } from '@squidharness/squid-client-ui-slots'
import type { GitHubConnectorStatus } from '@squidharness/squid-api-github-connector/client'
import type { GitHubActionError, GitHubConnectorFace, GitHubConnectorState, GitHubLoginState } from './github-controller.ts'
import css from './GitHubCard.module.css'

/** The card's translator. */
export type ConnectorsTranslate = TranslateNS<'settings.connectors'>

/** Where the GitHub CLI installers live. */
const INSTALL_URL = 'https://cli.github.com'

/** Search anchor of the card on the Connectors page. */
export const GITHUB_ANCHOR = 'github'

/** Props of {@link GitHubCard}. */
export interface GitHubCardProps {
  readonly t: ConnectorsTranslate
  readonly state: GitHubConnectorState
  readonly actions: Omit<GitHubConnectorFace, 'hooks'>
}

/**
 * The page that creates a classic token with the scopes the connector needs.
 * @param scopes - the scopes the Host reports.
 * @returns the github.com token page URL.
 */
export function tokenPageUrl(scopes: readonly string[]): string {
  const url = new URL('https://github.com/settings/tokens/new')
  url.searchParams.set('scopes', scopes.join(','))
  url.searchParams.set('description', 'SQUID')
  return url.href
}

/**
 * The one status line of the card and of the Plugins page summary.
 * @param t - the card's translator.
 * @param state - the card snapshot.
 * @returns the status text.
 */
export function statusText(t: ConnectorsTranslate, state: GitHubConnectorState): string {
  const { status } = state
  if (status === null) return t(state.loadFailed ? 'statusLoadFailed' : 'statusLoading')
  if (status.cli === 'missing') return t('statusMissing')
  return status.account === null ? t('statusDisconnected') : t('statusConnected', { login: status.account.login })
}

function statusDot(state: GitHubConnectorState): StateDotState {
  const { status } = state
  if (status === null) return state.loadFailed ? 'error' : 'ongoing'
  if (status.cli === 'missing') return 'warning'
  return status.account === null ? 'idle' : 'done'
}

function loginFailure(t: ConnectorsTranslate, login: Extract<GitHubLoginState, { phase: 'failed' }>): string {
  switch (login.reason) {
    case 'cli-missing': return t('failCliMissing')
    case 'timeout': return t('failTimeout')
    case 'git-setup-failed': return t('failGitSetup', { message: login.message })
    case 'unavailable': return t('failUnavailable')
    case 'login-failed': return login.message === '' ? t('failLoginPlain') : t('failLogin', { message: login.message })
  }
}

function actionFailure(t: ConnectorsTranslate, error: GitHubActionError): string {
  if (error.code === 'unavailable') return t('failUnavailable')
  if (error.code === 'github/cli-missing') return t('failCliMissing')
  if (error.code === 'github/git-setup-failed') return t('failGitSetup', { message: error.message })
  return t(error.action === 'disconnect' ? 'failLogout' : 'failLogin', { message: error.message })
}

/**
 * Render the GitHub connector card. It reads the status when it mounts.
 * @param props - translator, snapshot, and actions.
 * @returns the card.
 */
export function GitHubCard({ t, state, actions }: GitHubCardProps): ReactNode {
  const { load } = actions
  useEffect(() => { load() }, [load])
  const { status } = state
  return (
    <SettingsCard
      anchor={GITHUB_ANCHOR}
      icon={<IconGitHubMedium size={20} />}
      title={t('githubTitle')}
      description={t('githubDescription')}
    >
      <div className={css.body} data-connector="github">
        <p className={css.status} role="status">
          <StateDot state={statusDot(state)} />
          <span>{statusText(t, state)}</span>
          {status?.cli === 'available' && status.version !== '' && (
            <span className={css.version}>{t('cliVersion', { version: status.version })}</span>
          )}
        </p>
        {status === null
          ? state.loadFailed && <div className={css.row}><Button size="sm" variant="outline" onClick={load}>{t('retry')}</Button></div>
          : <StatusBody t={t} state={state} status={status} actions={actions} />}
      </div>
    </SettingsCard>
  )
}

function StatusBody({ t, state, status, actions }: GitHubCardProps & { readonly status: GitHubConnectorStatus }): ReactNode {
  if (status.cli === 'missing') {
    return (
      <>
        <p className={css.hint}>{t('missingHint')}</p>
        <div className={css.row}>
          <a className={css.link} href={INSTALL_URL} target="_blank" rel="noreferrer">{t('installCli')}</a>
          <Button size="sm" variant="outline" onClick={actions.load} disabled={state.loading}>{t('recheck')}</Button>
        </div>
      </>
    )
  }
  if (status.account !== null) return <Connected t={t} state={state} actions={actions} />
  return <SignIn t={t} state={state} actions={actions} scopes={status.loginScopes} />
}

function Connected({ t, state, actions }: GitHubCardProps): ReactNode {
  const [confirming, setConfirming] = useState(false)
  const busy = state.pending === 'disconnect'
  return (
    <>
      <div className={css.capabilities}>
        <p className={css.label}>{t('capabilities')}</p>
        <ul className={css.list}>
          <li>{t('capCommit')}</li>
          <li>{t('capBranches')}</li>
          <li>{t('capRead')}</li>
        </ul>
      </div>
      {state.error !== null && <p className={css.error} role="alert">{actionFailure(t, state.error)}</p>}
      {confirming
        ? (
          <div className={css.confirm}>
            <p className={css.hint}>{t('disconnectConfirm')}</p>
            <div className={css.row}>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => { actions.disconnect(); setConfirming(false) }}>{t('disconnect')}</Button>
              <Button size="sm" onClick={() => { setConfirming(false) }}>{t('cancel')}</Button>
            </div>
          </div>
        )
        : (
          <div className={css.row}>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => { setConfirming(true) }}>
              {busy ? t('disconnecting') : t('disconnect')}
            </Button>
          </div>
        )}
    </>
  )
}

function SignIn({ t, state, actions, scopes }: GitHubCardProps & { readonly scopes: readonly string[] }): ReactNode {
  const [tokenOpen, setTokenOpen] = useState(false)
  const { login } = state
  if (login.phase === 'starting' || login.phase === 'code') return <DeviceCode t={t} login={login} onCancel={actions.cancelLogin} />
  return (
    <>
      {login.phase === 'failed' && <p className={css.error} role="alert">{loginFailure(t, login)}</p>}
      {tokenOpen
        ? <TokenForm t={t} state={state} actions={actions} scopes={scopes} onClose={() => { setTokenOpen(false) }} />
        : (
          <div className={css.row}>
            <Button size="sm" variant="primary" onClick={actions.connect}>{t('connect')}</Button>
            <Button size="sm" variant="outline" onClick={() => { setTokenOpen(true) }}>{t('useToken')}</Button>
          </div>
        )}
    </>
  )
}

function DeviceCode({ t, login, onCancel }: {
  readonly t: ConnectorsTranslate
  readonly login: Extract<GitHubLoginState, { phase: 'starting' | 'code' }>
  readonly onCancel: () => void
}): ReactNode {
  const [copied, setCopied] = useState<string>()
  const code = login.phase === 'code' ? login.code : undefined
  return (
    <div className={css.device}>
      {login.phase === 'code' && (
        <>
          <p className={css.label}>{t('codeLabel')}</p>
          <div className={css.codeRow}>
            <code className={css.code} data-device-code="">{login.code}</code>
            <Button size="sm" variant="outline" onClick={() => {
              void writeClipboard(login.code).then((ok) => { if (ok) setCopied(login.code) })
            }}>
              {copied === code ? t('copied') : t('copy')}
            </Button>
          </div>
          <p className={css.hint}>{t('codeHint')}</p>
          <a className={css.link} href={login.url} target="_blank" rel="noreferrer">{t('openDevicePage')}</a>
        </>
      )}
      <p className={css.waiting} role="status">
        <PixelSpinner />
        <span>{t(login.phase === 'code' ? 'waiting' : 'starting')}</span>
      </p>
      <div className={css.row}>
        <Button size="sm" variant="outline" onClick={onCancel}>{t('cancel')}</Button>
      </div>
    </div>
  )
}

function TokenForm({ t, state, actions, scopes, onClose }: GitHubCardProps & {
  readonly scopes: readonly string[]
  readonly onClose: () => void
}): ReactNode {
  const [token, setToken] = useState('')
  const inputId = useId()
  const saving = state.pending === 'token'
  const submit = (): void => {
    void actions.saveToken(token).then((ok) => { if (ok) setToken('') })
  }
  return (
    <form className={css.token} onSubmit={(event) => { event.preventDefault(); submit() }}>
      <label className={css.label} htmlFor={inputId}>{t('tokenLabel')}</label>
      <Input
        id={inputId}
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={token}
        disabled={saving}
        onChange={(event) => { setToken(event.target.value) }}
      />
      <p className={css.hint}>
        {t('tokenHint', { scopes: scopes.join(', ') })}{' '}
        <a className={css.link} href={tokenPageUrl(scopes)} target="_blank" rel="noreferrer">{t('createToken')}</a>
      </p>
      {state.error?.action === 'token' && <p className={css.error} role="alert">{actionFailure(t, state.error)}</p>}
      <div className={css.row}>
        <Button type="submit" size="sm" variant="primary" disabled={saving || token.trim() === ''}>
          {saving ? t('saving') : t('save')}
        </Button>
        <Button size="sm" variant="outline" disabled={saving} onClick={onClose}>{t('cancel')}</Button>
      </div>
    </form>
  )
}
