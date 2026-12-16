// @vitest-environment jsdom
/** Add provider in two steps: the known-provider grid, then its key form or the compatible-provider form (spec client/0004 AC-14). */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { RemoteError } from '@squidharness/squid-client-test-runtime'
import { guessProtocol, routeFromName } from '../src/client/CustomProviderCard.tsx'
import { protocolLabel } from '../src/client/protocol-label.ts'
import { en } from '../src/client/locales.ts'
import { mountFace, openKnown, OPENAI_TARGET, remoteOk, scriptedFace } from './models-page.client.tsx'
import { providerCopy } from '../src/client/ModelsSection.tsx'

afterEach(cleanup)

/** The scripted face, with the shipped endpoint and protocol the adapter names for two routes. */
function faceWithEndpoints() {
  const scripted = scriptedFace()
  scripted.face.llm.listConfigurableProviders.mockResolvedValue(remoteOk([
    { provider: 'deepseek-official', displayName: 'DeepSeek', settingsNs: 'llm-deepseek', settingsPath: [] },
    {
      provider: 'openai', displayName: 'openai', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'openai'],
      baseURL: 'https://proxy.example/v1', api: 'openai-responses',
    },
    {
      provider: 'anthropic', displayName: 'Anthropic', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'anthropic'],
      baseURL: 'https://api.anthropic.com/v1', api: 'anthropic-messages',
    },
  ]))
  return scripted
}

/** A listing refusal carrying the HTTP status the endpoint answered with. */
function listingRefused(status: number) {
  return { ok: false as const, error: new RemoteError('llm/model-discovery-rejected', `listing answered ${String(status)}`, { settingsNs: 'llm-pi-ai', status }) }
}

function openOther(): void {
  fireEvent.click(screen.getByRole('button', { name: en.add }))
  fireEvent.click(screen.getByRole('button', { name: en.addOther }))
}

describe('Add provider (spec client/0004 AC-14)', () => {
  it('AC-14 fills a known provider\'s base URL and protocol, stores its key on Connect, and checks it once', async () => {
    const scripted = faceWithEndpoints()
    const { mutate, set } = await mountFace(scripted)
    openKnown('Anthropic')
    const summary = screen.getByText(en.baseUrl, { selector: 'dt' }).closest('dl')!
    expect(within(summary).getByText('https://api.anthropic.com/v1')).toBeTruthy()
    expect(within(summary).getByText(protocolLabel(key => en[key], 'anthropic-messages'))).toBeTruthy()
    // The editor's own placeholder names the same endpoint.
    expect(scripted.face.providerHealth.check).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText(en.keyInput), { target: { value: 'sk-ant' } })
    fireEvent.click(screen.getByRole('button', { name: en.connect }))
    await waitFor(() => { expect(set).toHaveBeenCalledWith('ANTHROPIC_API_KEY', 'sk-ant') })
    expect(mutate).toHaveBeenCalledWith('llm-pi-ai', [{ op: 'set', path: ['providers', 'anthropic', 'apiKeyEnv'], value: 'ANTHROPIC_API_KEY' }], 0)
    await waitFor(() => { expect(scripted.face.providerHealth.check).toHaveBeenCalledExactlyOnceWith({ provider: 'anthropic' }) })
    expect(screen.queryByRole('button', { name: en.back })).toBeNull()
  })

  it('AC-14 names each model\'s own protocol for a known provider without a route-level one', async () => {
    const scripted = scriptedFace()
    await mountFace(scripted)
    openKnown('anthropic')
    const summary = screen.getByText(en.baseUrl, { selector: 'dt' }).closest('dl')!
    expect(within(summary).getByText(en.baseUrlDefault)).toBeTruthy()
    expect(within(summary).getByText(en.protocolUnknown)).toBeTruthy()
  })

  it('AC-14 derives the id from the name and guesses the protocol from the base URL until the user picks one', async () => {
    await mountFace(scriptedFace())
    openOther()
    fireEvent.change(screen.getByLabelText(en.customDisplayName), { target: { value: 'Acme Gateway' } })
    const route = screen.getByRole<HTMLInputElement>('textbox', { name: en.customRoute })
    expect(route.value).toBe('acme-gateway')
    const protocol = screen.getByLabelText<HTMLSelectElement>(en.customApi)
    fireEvent.change(screen.getByLabelText(en.baseUrl), { target: { value: 'https://relay.example/anthropic' } })
    expect(protocol.value).toBe('anthropic-messages')
    fireEvent.change(screen.getByLabelText(en.baseUrl), { target: { value: 'https://relay.example/v1' } })
    expect(protocol.value).toBe('openai-completions')
    fireEvent.change(protocol, { target: { value: 'openai-responses' } })
    fireEvent.change(screen.getByLabelText(en.baseUrl), { target: { value: 'https://relay.example/anthropic' } })
    expect(protocol.value).toBe('openai-responses')
    // A typed id stops following the name.
    fireEvent.change(route, { target: { value: 'relay' } })
    fireEvent.change(screen.getByLabelText(en.customDisplayName), { target: { value: 'Relay Two' } })
    expect(route.value).toBe('relay')
  })

  it('AC-14 saves the provider and its fetched models, retrying once with the other protocol on 404', async () => {
    const scripted = scriptedFace()
    scripted.face.llm.discoverModels
      .mockResolvedValueOnce(listingRefused(404))
      .mockResolvedValueOnce(remoteOk([{ id: 'claude-x', name: 'Claude X' }]))
    const { mutate, set } = await mountFace(scripted)
    openOther()
    fireEvent.change(screen.getByLabelText(en.customDisplayName), { target: { value: 'Acme' } })
    fireEvent.change(screen.getByLabelText(en.baseUrl), { target: { value: 'https://acme.example/v1' } })
    fireEvent.change(screen.getByLabelText(en.keyInput), { target: { value: 'sk-acme' } })
    fireEvent.click(screen.getByRole('button', { name: en.connect }))
    await waitFor(() => { expect(mutate).toHaveBeenCalledOnce() })
    expect(scripted.face.llm.discoverModels.mock.calls.map(call => call[1])).toEqual([
      { baseURL: 'https://acme.example/v1', api: 'openai-completions', apiKey: 'sk-acme' },
      { baseURL: 'https://acme.example/v1', api: 'anthropic-messages', apiKey: 'sk-acme' },
    ])
    expect(mutate.mock.calls[0]).toEqual(['llm-pi-ai', [{
      op: 'set',
      path: ['providers', 'acme'],
      value: {
        displayName: 'Acme',
        apiKeyEnv: 'ACME_API_KEY',
        api: 'anthropic-messages',
        baseURL: 'https://acme.example/v1',
        models: [{ id: 'claude-x', name: 'Claude X' }],
      },
    }], 0])
    await waitFor(() => { expect(set).toHaveBeenCalledWith('ACME_API_KEY', 'sk-acme') })
    await waitFor(() => { expect(screen.queryByRole('textbox', { name: en.customRoute })).toBeNull() })
  })

  it('AC-14 retries an Anthropic guess with OpenAI Chat Completions on 405', async () => {
    const scripted = scriptedFace()
    scripted.face.llm.discoverModels
      .mockResolvedValueOnce(listingRefused(405))
      .mockResolvedValueOnce(remoteOk([{ id: 'gpt-x', name: 'GPT X' }]))
    const { mutate } = await mountFace(scripted)
    openOther()
    fireEvent.change(screen.getByLabelText(en.customDisplayName), { target: { value: 'Relay' } })
    fireEvent.change(screen.getByLabelText(en.baseUrl), { target: { value: 'https://relay.example/anthropic' } })
    fireEvent.click(screen.getByRole('button', { name: en.connect }))
    await waitFor(() => { expect(mutate).toHaveBeenCalledOnce() })
    expect(scripted.face.llm.discoverModels.mock.calls.map(call => (call[1] as { api: string }).api))
      .toEqual(['anthropic-messages', 'openai-completions'])
  })

  it('AC-14 reports a refusal that does not suggest another protocol without retrying', async () => {
    const scripted = scriptedFace()
    scripted.face.llm.discoverModels.mockResolvedValue(listingRefused(500))
    const { mutate } = await mountFace(scripted)
    openOther()
    fireEvent.change(screen.getByLabelText(en.customDisplayName), { target: { value: 'Acme' } })
    fireEvent.change(screen.getByLabelText(en.baseUrl), { target: { value: 'https://acme.example/v1' } })
    fireEvent.click(screen.getByRole('button', { name: en.connect }))
    await screen.findByText('listing answered 500')
    expect(scripted.face.llm.discoverModels).toHaveBeenCalledOnce()
    expect(mutate).not.toHaveBeenCalled()
  })

  it('AC-14 keeps the protocol that answered first and reports an empty listing', async () => {
    const scripted = scriptedFace()
    scripted.face.llm.discoverModels
      .mockResolvedValueOnce(listingRefused(401))
      .mockResolvedValueOnce(listingRefused(401))
      .mockResolvedValueOnce(remoteOk([]))
    const { mutate } = await mountFace(scripted)
    openOther()
    fireEvent.change(screen.getByLabelText(en.customDisplayName), { target: { value: 'Acme' } })
    fireEvent.change(screen.getByLabelText(en.baseUrl), { target: { value: 'https://acme.example/v1' } })
    fireEvent.click(screen.getByRole('button', { name: en.connect }))
    await screen.findByText('listing answered 401')
    expect(scripted.face.llm.discoverModels).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: en.connect }))
    await screen.findByText(en.fetchEmpty)
    expect(mutate).not.toHaveBeenCalled()
  })

  it('AC-14 refuses an id another provider holds and the reserved combo id', async () => {
    await mountFace(scriptedFace())
    openOther()
    fireEvent.change(screen.getByLabelText(en.baseUrl), { target: { value: 'https://acme.example/v1' } })
    fireEvent.change(screen.getByLabelText(en.customDisplayName), { target: { value: 'OpenAI' } })
    expect(screen.getByText(en.customRouteTaken)).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.connect }).disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: en.customRoute }), { target: { value: 'combo' } })
    expect(screen.getByText(en.customRouteReserved)).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.connect }).disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: en.customRoute }), { target: { value: 'acme' } })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.connect }).disabled).toBe(false)
  })

  it('AC-14 duplicates a provider into Other with its endpoint and protocol filled in', async () => {
    await mountFace(faceWithEndpoints())
    fireEvent.click(screen.getByRole('button', { name: providerCopy(en.moreActions, OPENAI_TARGET) }))
    fireEvent.click(screen.getByRole('menuitem', { name: en.duplicate }))
    expect(screen.getByLabelText<HTMLInputElement>(en.customDisplayName).value).toBe('openai copy')
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.customRoute }).value).toBe('openai-copy')
    expect(screen.getByLabelText<HTMLInputElement>(en.baseUrl).value).toBe('https://proxy.example/v1')
    expect(screen.getByLabelText<HTMLSelectElement>(en.customApi).value).toBe('openai-responses')
  })

  it('AC-14 suggests ids and protocols from what the user typed', () => {
    expect(routeFromName('Acme Gateway!')).toBe('acme-gateway')
    expect(routeFromName('9 Lives')).toBe('p-9-lives')
    expect(routeFromName('***')).toBe('')
    expect(guessProtocol('not a url')).toBe('openai-completions')
    expect(guessProtocol('https://api.anthropic.com/v1')).toBe('anthropic-messages')
    expect(guessProtocol('https://relay.example/Anthropic/')).toBe('anthropic-messages')
    expect(guessProtocol('https://relay.example/v1')).toBe('openai-completions')
  })
})
