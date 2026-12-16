// @vitest-environment jsdom
/** The Connectors page and the GitHub plugin entry as Settings renders them (specs/client/0015 AC-7). */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector } from '@squidharness/squid-client-test-runtime'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import type { GitHubConnectorStatus } from '@squidharness/squid-api-github-connector/client'
import {
  ConnectorsSection, GitHubPluginItem, type ConnectorsSectionProps, type GitHubPluginItemProps,
} from '../src/client/ConnectorsSection.tsx'
import { tokenPageUrl } from '../src/client/GitHubCard.tsx'
import type { GitHubConnectorState } from '../src/client/github-controller.ts'
import { en, zh, type ConnectorsSettingsLocaleKey } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

type Dictionary = Record<ConnectorsSettingsLocaleKey, string>

const SCOPES = ['repo', 'read:org', 'workflow']
const MISSING: GitHubConnectorStatus = { cli: 'missing' }
const SIGNED_OUT: GitHubConnectorStatus = { cli: 'available', version: '2.0.0', account: null, loginScopes: SCOPES }
const SIGNED_IN: GitHubConnectorStatus = {
  cli: 'available', version: '', account: { login: 'octo-fixture', host: 'github.com', gitProtocol: 'https' }, loginScopes: SCOPES,
}

/** @param dictionary - the copy the translator reads. */
function translator(dictionary: Dictionary) {
  return (key: ConnectorsSettingsLocaleKey, params: Record<string, unknown> = {}) =>
    dictionary[key].replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]))
}

const BASE: GitHubConnectorState = { status: null, loading: false, loadFailed: false, login: { phase: 'idle' }, pending: null, error: null }

function actions() {
  return {
    load: vi.fn(),
    connect: vi.fn(),
    cancelLogin: vi.fn(),
    saveToken: vi.fn((_token: string) => Promise.resolve(true)),
    disconnect: vi.fn(),
  }
}

function renderSection(partial: Partial<GitHubConnectorState>, dictionary: Dictionary = en) {
  const store = createSnapshotStore<GitHubConnectorState>({ ...BASE, ...partial })
  const face = actions()
  const props = { t: translator(dictionary), ...face, useGithubConnector: bindSnapshotSelector(store) } as ConnectorsSectionProps
  const view = render(<ConnectorsSection {...props} />)
  const update = (next: Partial<GitHubConnectorState>) => { act(() => { store.set({ ...store.getSnapshot(), ...next }) }) }
  return { ...face, store, update, view }
}

function renderItem(view: 'summary' | 'page', partial: Partial<GitHubConnectorState>) {
  const store = createSnapshotStore<GitHubConnectorState>({ ...BASE, ...partial })
  const face = actions()
  const props = { view, t: translator(en), ...face, useGithubConnector: bindSnapshotSelector(store) } as GitHubPluginItemProps
  const result = render(<GitHubPluginItem {...props} />)
  return { ...face, result }
}

const button = (name: string) => screen.getByRole('button', { name })
const link = (name: string) => screen.getByRole<HTMLAnchorElement>('link', { name })

describe('Connectors section', () => {
  it('lists the GitHub card, loads its status on open, and shows the loading line', () => {
    const { load } = renderSection({})
    expect(screen.getByRole('heading', { name: en.nav })).toBeTruthy()
    expect(screen.getByText(en.githubDescription)).toBeTruthy()
    expect(screen.getByText(en.statusLoading)).toBeTruthy()
    expect(document.querySelector('[data-settings-row="github"] [data-connector="github"]')).not.toBeNull()
    expect(document.querySelector('[data-connector="github"] svg, [data-settings-row="github"] svg')).not.toBeNull()
    expect(load).toHaveBeenCalledOnce()
  })

  it('offers a retry when the first read failed', () => {
    const { load } = renderSection({ loadFailed: true })
    expect(screen.getByText(en.statusLoadFailed)).toBeTruthy()
    fireEvent.click(button(en.retry))
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('AC-7: links to the GitHub CLI installers and rechecks when gh is missing', () => {
    const { load, update } = renderSection({ status: MISSING })
    expect(screen.getByText(en.statusMissing)).toBeTruthy()
    const install = link(en.installCli)
    expect(install.href).toBe('https://cli.github.com/')
    expect(install.target).toBe('_blank')
    expect(install.rel).toBe('noreferrer')
    fireEvent.click(button(en.recheck))
    expect(load).toHaveBeenCalledTimes(2)
    update({ loading: true })
    expect((button(en.recheck) as HTMLButtonElement).disabled).toBe(true)
  })

  it('AC-7: offers Connect and Use a token while signed out, with the CLI version', () => {
    const { connect } = renderSection({ status: SIGNED_OUT })
    expect(screen.getByText(en.statusDisconnected)).toBeTruthy()
    expect(screen.getByText('GitHub CLI 2.0.0')).toBeTruthy()
    fireEvent.click(button(en.connect))
    expect(connect).toHaveBeenCalledOnce()
  })

  it('AC-7: shows the device code with copy, the device link, a waiting line, and cancel', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const open = vi.fn()
    vi.stubGlobal('open', open)
    const { cancelLogin, update } = renderSection({ status: SIGNED_OUT, login: { phase: 'starting' } })
    expect(screen.getByText(en.starting)).toBeTruthy()
    expect(document.querySelector('[data-device-code]')).toBeNull()

    update({ login: { phase: 'code', code: 'ABCD-1234', url: 'https://github.com/login/device' } })
    expect(document.querySelector('[data-device-code]')?.textContent).toBe('ABCD-1234')
    expect(screen.getByText(en.waiting)).toBeTruthy()
    const device = link(en.openDevicePage)
    expect(device.href).toBe('https://github.com/login/device')
    expect(device.target).toBe('_blank')
    expect(open).not.toHaveBeenCalled()

    await act(async () => { fireEvent.click(button(en.copy)) })
    expect(writeText).toHaveBeenCalledWith('ABCD-1234')
    expect(button(en.copied)).toBeTruthy()
    update({ login: { phase: 'code', code: 'WXYZ-9876', url: 'https://github.com/login/device' } })
    expect(button(en.copy)).toBeTruthy()

    fireEvent.click(button(en.cancel))
    expect(cancelLogin).toHaveBeenCalledOnce()
  })

  it('keeps the Copy label when the host refuses the clipboard write', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(() => Promise.reject(new Error('denied'))) } })
    renderSection({ status: SIGNED_OUT, login: { phase: 'code', code: 'ABCD-1234', url: 'https://github.com/login/device' } })
    await act(async () => { fireEvent.click(button(en.copy)) })
    expect(button(en.copy)).toBeTruthy()
  })

  it.each([
    [{ reason: 'cli-missing', message: '' }, en.failCliMissing],
    [{ reason: 'timeout', message: '' }, en.failTimeout],
    [{ reason: 'git-setup-failed', message: 'no git' }, 'Signed in, but Git could not be set up to use it: no git'],
    [{ reason: 'unavailable', message: 'socket' }, en.failUnavailable],
    [{ reason: 'login-failed', message: '' }, en.failLoginPlain],
    [{ reason: 'login-failed', message: 'denied' }, 'GitHub sign-in failed: denied'],
  ] as const)('explains a failed browser sign-in (%o)', (failure, text) => {
    renderSection({ status: SIGNED_OUT, login: { phase: 'failed', ...failure } })
    expect(screen.getByRole('alert').textContent).toBe(text)
    expect(button(en.connect)).toBeTruthy()
  })

  it('AC-7: saves a pasted token, links to a prefilled token page, and clears the field on success', async () => {
    const { saveToken, update } = renderSection({ status: SIGNED_OUT })
    fireEvent.click(button(en.useToken))
    const input = screen.getByLabelText(en.tokenLabel) as HTMLInputElement
    expect(input.type).toBe('password')
    expect(screen.getByText(/repo, read:org, workflow/)).toBeTruthy()
    const create = link(en.createToken)
    expect(create.href).toBe(tokenPageUrl(SCOPES))
    expect(new URL(create.href).searchParams.get('scopes')).toBe('repo,read:org,workflow')
    expect(new URL(create.href).searchParams.get('description')).toBe('SQUID')
    const save = button(en.save) as HTMLButtonElement
    expect(save.disabled).toBe(true)

    fireEvent.change(input, { target: { value: 'placeholder-token' } })
    expect(save.disabled).toBe(false)
    await act(async () => { fireEvent.submit(input.closest('form')!) })
    expect(saveToken).toHaveBeenCalledWith('placeholder-token')
    expect(input.value).toBe('')

    update({ pending: 'token' })
    expect(button(en.saving)).toBeTruthy()
    expect(input.disabled).toBe(true)
  })

  it('keeps the token and shows the refusal when the Host refuses it', async () => {
    const { saveToken, update } = renderSection({ status: SIGNED_OUT })
    saveToken.mockImplementation(() => Promise.resolve(false))
    fireEvent.click(button(en.useToken))
    const input = screen.getByLabelText(en.tokenLabel) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'bad' } })
    await act(async () => { fireEvent.click(button(en.save)) })
    expect(input.value).toBe('bad')

    update({ error: { action: 'token', code: 'github/login-failed', message: 'HTTP 401' } })
    expect(screen.getByRole('alert').textContent).toBe('GitHub sign-in failed: HTTP 401')
    update({ error: { action: 'token', code: 'github/cli-missing', message: '' } })
    expect(screen.getByRole('alert').textContent).toBe(en.failCliMissing)
    update({ error: { action: 'token', code: 'github/git-setup-failed', message: 'no git' } })
    expect(screen.getByRole('alert').textContent).toContain('no git')
    update({ error: { action: 'token', code: 'unavailable', message: 'x' } })
    expect(screen.getByRole('alert').textContent).toBe(en.failUnavailable)
    update({ error: { action: 'disconnect', code: 'github/logout-failed', message: 'x' } })
    expect(screen.queryByRole('alert')).toBeNull()

    fireEvent.click(button(en.cancel))
    expect(screen.queryByLabelText(en.tokenLabel)).toBeNull()
    expect(button(en.useToken)).toBeTruthy()
  })

  it('AC-7: shows the account and what the agent can do, and disconnects after a confirm step', () => {
    const { disconnect, update } = renderSection({ status: SIGNED_IN })
    expect(screen.getByText('Connected as @octo-fixture')).toBeTruthy()
    expect(screen.queryByText(/GitHub CLI /)).toBeNull()
    expect(screen.getByText(en.capabilities)).toBeTruthy()
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual([en.capCommit, en.capBranches, en.capRead])

    fireEvent.click(button(en.disconnect))
    expect(screen.getByText(en.disconnectConfirm)).toBeTruthy()
    fireEvent.click(button(en.cancel))
    expect(screen.queryByText(en.disconnectConfirm)).toBeNull()
    expect(disconnect).not.toHaveBeenCalled()

    fireEvent.click(button(en.disconnect))
    fireEvent.click(button(en.disconnect))
    expect(disconnect).toHaveBeenCalledOnce()
    expect(screen.queryByText(en.disconnectConfirm)).toBeNull()

    update({ pending: 'disconnect' })
    expect((button(en.disconnecting) as HTMLButtonElement).disabled).toBe(true)
    update({ pending: null, error: { action: 'disconnect', code: 'github/logout-failed', message: 'keyring locked' } })
    expect(screen.getByRole('alert').textContent).toBe('GitHub sign-out failed: keyring locked')
  })

  it('renders in Chinese', () => {
    renderSection({ status: SIGNED_IN }, zh)
    expect(screen.getByText('已连接为 @octo-fixture')).toBeTruthy()
    expect(screen.getByRole('heading', { name: zh.nav })).toBeTruthy()
  })
})

describe('GitHub plugin entry', () => {
  it('AC-7: summarizes the status as text and loads it', () => {
    const missing = renderItem('summary', { status: MISSING })
    expect(missing.result.container.textContent).toBe(en.statusMissing)
    expect(missing.load).toHaveBeenCalledOnce()
    cleanup()
    expect(renderItem('summary', { status: SIGNED_IN }).result.container.textContent).toBe('Connected as @octo-fixture')
    cleanup()
    expect(renderItem('summary', { status: SIGNED_OUT }).result.container.textContent).toBe(en.statusDisconnected)
  })

  it('AC-7: renders the GitHub card as its page', () => {
    const page = renderItem('page', { status: SIGNED_OUT })
    expect(button(en.connect)).toBeTruthy()
    expect(page.load).toHaveBeenCalledOnce()
  })
})
