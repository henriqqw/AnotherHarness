// @vitest-environment jsdom
/** Add provider's "Other" step and its Duplicate prefill (client/0004 AC-14). */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { guessProtocol, otherProtocol, OtherProviderForm, routeSlug } from '../src/client/OtherProviderForm.tsx'
import type { OtherProviderFormProps } from '../src/client/OtherProviderForm.tsx'
import type { SettingsNamespaceView } from '@anotherharness/ah-api-remotes/client'
import type { ModelDiscoveryOutcome, ModelsOperations, SettingsWriteOutcome } from '../src/client/operations.ts'
import { createModelsOperations } from '../src/client/operations.ts'
import { RemoteError } from '@anotherharness/ah-client-test-runtime'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t: OtherProviderFormProps['t'] = key => en[key]
const PROTOCOLS = ['openai-completions', 'openai-responses', 'anthropic-messages']
const FOUND: ModelDiscoveryOutcome = { kind: 'found', models: [{ id: 'gpt-x', name: 'GPT X', contextWindow: 8000 }] }
const WRITTEN: SettingsWriteOutcome = { kind: 'written', view: {} as SettingsNamespaceView }

/** Host operations scripted per case; nothing reaches a network. */
function scripted(overrides: Partial<{
  discover: ModelsOperations['discoverModels']
  write: ModelsOperations['writeSettings']
  store: ModelsOperations['storeCredential']
}> = {}) {
  const discoverModels = vi.fn(overrides.discover ?? (() => Promise.resolve(FOUND)))
  const writeSettings = vi.fn(overrides.write ?? (() => Promise.resolve(WRITTEN)))
  const storeCredential = vi.fn(overrides.store ?? (() => Promise.resolve(undefined)))
  const operations: ModelsOperations = {
    describeCredential: vi.fn(() => Promise.resolve(undefined)),
    storeCredential,
    removeCredential: vi.fn(() => Promise.resolve(undefined)),
    writeSettings,
    discoverModels,
  }
  return { operations, discoverModels, writeSettings, storeCredential }
}

function mount(props: Partial<OtherProviderFormProps> = {}, ops = scripted()) {
  const onClose = vi.fn()
  const onBack = vi.fn()
  render(
    <OtherProviderForm
      taken={['openai']}
      protocols={PROTOCOLS}
      revision={7}
      operations={ops.operations}
      t={t}
      readOnly={false}
      onClose={onClose}
      onBack={onBack}
      {...props}
    />,
  )
  return { ...ops, onClose, onBack }
}

const field = (label: string): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(label)
const type = (label: string, value: string): void => { fireEvent.change(field(label), { target: { value } }) }
const connectButton = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>('button', { name: en.connect })

describe('route ids and protocol guesses', () => {
  it('AC-14 derives the id from the name', () => {
    expect(routeSlug('Acme Gateway')).toBe('acme-gateway')
    expect(routeSlug('  9 Lives AI!! ')).toBe('lives-ai')
    expect(routeSlug('Café')).toBe('cafe')
    expect(routeSlug('中文')).toBe('')
    expect(routeSlug(`a${'-b'.repeat(40)}`)).toHaveLength(63)
  })

  it('AC-14 guesses Anthropic Messages from an /anthropic path or the Anthropic host, OpenAI otherwise', () => {
    expect(guessProtocol('https://api.minimax.io/anthropic')).toBe('anthropic-messages')
    expect(guessProtocol('https://relay.example/anthropic/')).toBe('anthropic-messages')
    expect(guessProtocol('https://api.anthropic.com')).toBe('anthropic-messages')
    expect(guessProtocol('https://anthropic.com/v1')).toBe('anthropic-messages')
    expect(guessProtocol('https://relay.example/v1')).toBe('openai-completions')
    expect(guessProtocol('not a url')).toBe('openai-completions')
    expect(otherProtocol('anthropic-messages')).toBe('openai-completions')
    expect(otherProtocol('openai-completions')).toBe('anthropic-messages')
    expect(otherProtocol('openai-responses')).toBeUndefined()
  })
})

describe('Other provider', () => {
  it('AC-14 follows the name with the id until the id is edited, and the URL with the protocol until one is picked', () => {
    mount()
    type(en.otherName, 'Acme Gateway')
    expect(field(en.customRoute).value).toBe('acme-gateway')
    type(en.customRoute, 'acme')
    type(en.otherName, 'Acme Relay')
    expect(field(en.customRoute).value).toBe('acme')

    type(en.baseUrl, 'https://relay.example/anthropic')
    const protocol = screen.getByLabelText<HTMLSelectElement>(en.customApi)
    expect(protocol.value).toBe('anthropic-messages')
    expect(screen.getByText(en.otherProtocolGuessed)).toBeTruthy()
    expect(field(en.baseUrl).placeholder).toBe(en.customAnthropicBaseUrlPlaceholder)
    fireEvent.change(protocol, { target: { value: 'openai-responses' } })
    type(en.baseUrl, 'https://relay.example/v1')
    expect(protocol.value).toBe('openai-responses')
    expect(screen.queryByText(en.otherProtocolGuessed)).toBeNull()
    expect(field(en.baseUrl).placeholder).toBe(en.customBaseUrlPlaceholder)
  })

  it('AC-14 refuses an invalid, reserved, or taken id, a non-HTTP URL, and an unusable key', () => {
    const { discoverModels } = mount()
    type(en.baseUrl, 'https://relay.example/v1')
    expect(connectButton().disabled).toBe(true)
    type(en.customRoute, '9lives')
    expect(screen.getByText(en.customRouteInvalid)).toBeTruthy()
    expect(field(en.customRoute).getAttribute('aria-invalid')).toBe('true')
    type(en.customRoute, 'combo')
    expect(screen.getByText(en.customRouteReserved)).toBeTruthy()
    type(en.customRoute, 'openai')
    expect(screen.getByText(en.customRouteTaken)).toBeTruthy()
    type(en.customRoute, 'acme')
    expect(screen.getByText(en.customRouteHint)).toBeTruthy()
    expect(connectButton().disabled).toBe(false)

    type(en.baseUrl, 'ftp://relay.example')
    expect(screen.getByText(en.customBaseUrlInvalid)).toBeTruthy()
    expect(connectButton().disabled).toBe(true)
    type(en.baseUrl, 'not a url')
    expect(field(en.baseUrl).getAttribute('aria-invalid')).toBe('true')
    type(en.baseUrl, 'https://relay.example/v1')

    type(en.keyInput, '   ')
    expect(screen.getByText(en.keyBlankNew)).toBeTruthy()
    expect(connectButton().disabled).toBe(true)
    type(en.keyInput, 'OPENAI_API_KEY=sk-x')
    expect(connectButton().disabled).toBe(true)
    expect(discoverModels).not.toHaveBeenCalled()
  })

  it('AC-14 lists the models with the typed key, then writes the whole profile and the key', async () => {
    const { discoverModels, writeSettings, storeCredential, onClose } = mount()
    type(en.otherName, 'Acme Gateway')
    type(en.baseUrl, '  https://relay.example/v1  ')
    type(en.keyInput, ' sk-acme ')
    fireEvent.click(connectButton())
    await waitFor(() => { expect(onClose).toHaveBeenCalledWith({ provider: 'acme-gateway', displayName: 'Acme Gateway' }) })
    expect(discoverModels).toHaveBeenCalledWith('llm-pi-ai', {
      baseURL: 'https://relay.example/v1', api: 'openai-completions', apiKey: 'sk-acme',
    })
    expect(writeSettings).toHaveBeenCalledWith('llm-pi-ai', [{
      op: 'set',
      path: ['providers', 'acme-gateway'],
      value: {
        displayName: 'Acme Gateway',
        apiKeyEnv: 'ACME_GATEWAY_API_KEY',
        api: 'openai-completions',
        baseURL: 'https://relay.example/v1',
        models: [{ id: 'gpt-x', name: 'GPT X', contextWindow: 8000 }],
      },
    }], 7)
    expect(storeCredential).toHaveBeenCalledWith('ACME_GATEWAY_API_KEY', 'sk-acme')
  })

  it('AC-14 stores no name equal to the id and no key reference without a key', async () => {
    const { discoverModels, writeSettings, storeCredential, onClose } = mount()
    type(en.customRoute, 'acme')
    type(en.baseUrl, 'http://localhost:11434/v1')
    fireEvent.click(connectButton())
    await waitFor(() => { expect(onClose).toHaveBeenCalledWith({ provider: 'acme', displayName: 'acme' }) })
    expect(discoverModels.mock.calls[0]?.[1]).not.toHaveProperty('apiKey')
    const profile = (writeSettings.mock.calls[0]?.[1] as { value: Record<string, unknown> }[])[0]?.value
    expect(profile).not.toHaveProperty('displayName')
    expect(profile).not.toHaveProperty('apiKeyEnv')
    expect(storeCredential).not.toHaveBeenCalled()
  })

  it.each([401, 404, 405])('AC-14 retries once with the other protocol after a %i and adopts it', async (status) => {
    const discover = vi.fn((_ns: string, request: { api?: string }) => Promise.resolve<ModelDiscoveryOutcome>(
      request.api === 'anthropic-messages' ? FOUND : { kind: 'refused', message: 'no', status },
    ))
    const { writeSettings, onClose } = mount({}, scripted({ discover }))
    type(en.customRoute, 'acme')
    type(en.baseUrl, 'https://relay.example/v1')
    fireEvent.click(connectButton())
    await waitFor(() => { expect(onClose).toHaveBeenCalledOnce() })
    expect(discover.mock.calls.map(call => call[1].api)).toEqual(['openai-completions', 'anthropic-messages'])
    expect(writeSettings.mock.calls[0]?.[1][0]).toMatchObject({ value: { api: 'anthropic-messages' } })
  })

  it('AC-14 reports the first refusal when the other protocol fails too, and writes nothing', async () => {
    const discover = vi.fn((_ns: string, request: { api?: string }) => Promise.resolve<ModelDiscoveryOutcome>(
      { kind: 'refused', message: `refused ${String(request.api)}`, status: 401 },
    ))
    const { writeSettings, onClose } = mount({}, scripted({ discover }))
    type(en.customRoute, 'acme')
    type(en.baseUrl, 'https://relay.example/v1')
    fireEvent.click(connectButton())
    expect((await screen.findByRole('alert')).textContent).toBe('refused openai-completions')
    expect(discover).toHaveBeenCalledTimes(2)
    expect(writeSettings).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('AC-14 does not retry another status, nor a protocol outside the guessed pair', async () => {
    const discover = vi.fn(() => Promise.resolve<ModelDiscoveryOutcome>({ kind: 'refused', message: 'down', status: 500 }))
    mount({}, scripted({ discover }))
    type(en.customRoute, 'acme')
    type(en.baseUrl, 'https://relay.example/v1')
    fireEvent.click(connectButton())
    await screen.findByText('down')
    expect(discover).toHaveBeenCalledOnce()
    cleanup()

    const unauthorized = vi.fn(() => Promise.resolve<ModelDiscoveryOutcome>({ kind: 'refused', message: 'no key', status: 401 }))
    mount({}, scripted({ discover: unauthorized }))
    type(en.customRoute, 'acme')
    type(en.baseUrl, 'https://relay.example/v1')
    fireEvent.change(screen.getByLabelText(en.customApi), { target: { value: 'openai-responses' } })
    fireEvent.click(connectButton())
    await screen.findByText('no key')
    expect(unauthorized).toHaveBeenCalledOnce()
    cleanup()

    // The other protocol is not one this namespace serves.
    const only = vi.fn(() => Promise.resolve<ModelDiscoveryOutcome>({ kind: 'refused', message: 'nope', status: 404 }))
    mount({ protocols: ['openai-completions'] }, scripted({ discover: only }))
    type(en.customRoute, 'acme')
    type(en.baseUrl, 'https://relay.example/v1')
    fireEvent.click(connectButton())
    await screen.findByText('nope')
    expect(only).toHaveBeenCalledOnce()
  })

  it('AC-14 refuses an endpoint that lists no models', async () => {
    const { writeSettings } = mount({}, scripted({ discover: () => Promise.resolve({ kind: 'found', models: [] }) }))
    type(en.customRoute, 'acme')
    type(en.baseUrl, 'https://relay.example/v1')
    fireEvent.click(connectButton())
    await screen.findByText(en.otherNoModels)
    expect(writeSettings).not.toHaveBeenCalled()
  })

  it('AC-14 reports a refused or conflicting profile write', async () => {
    mount({}, scripted({ write: () => Promise.resolve({ kind: 'refused', message: 'read-only document' }) }))
    type(en.customRoute, 'acme')
    type(en.baseUrl, 'https://relay.example/v1')
    fireEvent.click(connectButton())
    await screen.findByText('read-only document')
    cleanup()

    mount({}, scripted({ write: () => Promise.resolve({ kind: 'conflict', message: 'moved' }) }))
    type(en.customRoute, 'acme')
    type(en.baseUrl, 'https://relay.example/v1')
    fireEvent.click(connectButton())
    await screen.findByText(en.conflict)
  })

  it('AC-14 retries only the key once the profile landed, and Back then reports the provider', async () => {
    const store = vi.fn<ModelsOperations['storeCredential']>()
      .mockResolvedValueOnce('credential store unavailable')
      .mockResolvedValueOnce(undefined)
    const { writeSettings, discoverModels, onClose, onBack } = mount({}, scripted({ store }))
    type(en.otherName, 'Acme')
    type(en.baseUrl, 'https://relay.example/v1')
    type(en.keyInput, 'sk-acme')
    fireEvent.click(connectButton())
    await screen.findByText('credential store unavailable')
    // The profile fields lock; only the key stays editable.
    expect(field(en.otherName).disabled).toBe(true)
    expect(field(en.keyInput).disabled).toBe(false)
    fireEvent.click(connectButton())
    await waitFor(() => { expect(onClose).toHaveBeenCalledWith({ provider: 'acme', displayName: 'Acme' }) })
    expect(writeSettings).toHaveBeenCalledOnce()
    expect(discoverModels).toHaveBeenCalledOnce()
    expect(store).toHaveBeenCalledTimes(2)
    cleanup()

    const failing = vi.fn<ModelsOperations['storeCredential']>().mockResolvedValue('still down')
    const second = mount({}, scripted({ store: failing }))
    type(en.customRoute, 'acme')
    type(en.baseUrl, 'https://relay.example/v1')
    type(en.keyInput, 'sk-acme')
    fireEvent.click(connectButton())
    await screen.findByText('still down')
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    expect(second.onClose).toHaveBeenCalledWith({ provider: 'acme', displayName: 'acme' })
    expect(second.onBack).not.toHaveBeenCalled()
    expect(onBack).not.toHaveBeenCalled()
  })

  it('AC-14 goes back to the grid before anything was written', () => {
    const { onBack, onClose } = mount()
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    expect(onBack).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('AC-14 starts from the values Duplicate carries', () => {
    mount({ prefill: { name: 'Acme copy', baseURL: 'https://relay.example/anthropic', api: 'openai-completions' } })
    expect(field(en.otherName).value).toBe('Acme copy')
    expect(field(en.customRoute).value).toBe('acme-copy')
    expect(field(en.baseUrl).value).toBe('https://relay.example/anthropic')
    expect(screen.getByLabelText<HTMLSelectElement>(en.customApi).value).toBe('openai-completions')
    expect(screen.queryByText(en.otherProtocolGuessed)).toBeNull()
  })

  it('falls back to the first protocol the namespace serves when the guess is not one of them', () => {
    mount({ protocols: ['openai-responses'] })
    expect(screen.getByLabelText<HTMLSelectElement>(en.customApi).value).toBe('openai-responses')
  })

  it('names each protocol by its product name and an unknown one by its identifier', () => {
    mount({ protocols: [...PROTOCOLS, 'google-generative-ai'] })
    const options = [...screen.getByLabelText<HTMLSelectElement>(en.customApi).options]
    expect(options.map(option => [option.value, option.textContent])).toEqual([
      ['openai-completions', en.protocolOpenAiCompletions],
      ['openai-responses', en.protocolOpenAiResponses],
      ['anthropic-messages', en.protocolAnthropicMessages],
      ['google-generative-ai', 'google-generative-ai'],
    ])
  })

  it('keeps the guess when the namespace declares no protocol', () => {
    mount({ protocols: [] })
    type(en.baseUrl, 'https://relay.example/anthropic')
    expect(field(en.baseUrl).placeholder).toBe(en.customAnthropicBaseUrlPlaceholder)
  })

  it('locks every field in a read-only deployment', () => {
    mount({ readOnly: true })
    for (const label of [en.otherName, en.customRoute, en.baseUrl, en.keyInput]) expect(field(label).disabled).toBe(true)
    expect(connectButton().disabled).toBe(true)
  })

  it('shows Connecting while the endpoint is asked', async () => {
    const listed = Promise.withResolvers<ModelDiscoveryOutcome>()
    mount({}, scripted({ discover: () => listed.promise }))
    type(en.customRoute, 'acme')
    type(en.baseUrl, 'https://relay.example/v1')
    fireEvent.click(connectButton())
    expect(screen.getByRole('button', { name: en.connecting })).toBeTruthy()
    await act(async () => { listed.resolve(FOUND) })
  })
})

describe('model discovery outcome', () => {
  it('AC-14 carries the endpoint\'s HTTP status of a rejected listing, and nothing else', async () => {
    const answers = [
      new RemoteError('llm/model-discovery-rejected', 'unauthorized', { settingsNs: 'llm-pi-ai', status: 401 }),
      new RemoteError('llm/model-discovery-rejected', 'bad url', { settingsNs: 'llm-pi-ai' }),
      new RemoteError('gateway/internal', 'down', {}),
    ]
    const discoverModels = vi.fn(() => Promise.resolve({ ok: false as const, error: answers.shift()! }))
    const operations = createModelsOperations({ remote: { llm: { discoverModels } } } as never)
    expect(await operations.discoverModels('llm-pi-ai', { baseURL: 'https://relay.example/v1' }))
      .toEqual({ kind: 'refused', message: 'unauthorized', status: 401 })
    expect(await operations.discoverModels('llm-pi-ai', {})).toEqual({ kind: 'refused', message: 'bad url' })
    expect(await operations.discoverModels('llm-pi-ai', {})).toEqual({ kind: 'refused', message: 'down' })
  })
})
