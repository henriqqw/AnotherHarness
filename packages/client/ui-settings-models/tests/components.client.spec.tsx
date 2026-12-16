// @vitest-environment jsdom
/** Section, setup-card, and hand-written editor behavior over a scripted wire face. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Schema from '@squidharness/schemastery'
import { bindSnapshotSelector } from '@squidharness/squid-client-test-runtime'
import type {
  CredentialInfo, RemoteResult, SettingsNamespaceView,
} from '@squidharness/squid-api-remotes/client'
import type { JsonValue } from '@squidharness/squid-util-values'
import {
  ModelsSection, needsSetup, providerCopy, providerTargetLabel, removeProviderProfile,
} from '../src/client/ModelsSection.tsx'
import type { ModelsSectionProps } from '../src/client/ModelsSection.tsx'
import { ProviderEditor, pathOps } from '../src/client/ProviderEditor.tsx'
import {
  DeepSeekModelsEditor, formatCapacity, modelDrafts, parseCapacity, validateDeepSeekModels,
} from '../src/client/DeepSeekModelsEditor.tsx'
import { apiKeyFailure } from '../src/client/apiKey.ts'
import { SettingsDescribeMirror } from '@squidharness/squid-client-ui-settings/src/client/settings-mirror.ts'
import { deriveKeyRef, ModelsSettingsStore } from '../src/client/store.ts'
import type { ProviderRow } from '../src/client/store.ts'
import { en, zh } from '../src/client/locales.ts'
import { settingsSchema } from './settings-schema.client.ts'
import { pageHooks } from './page-hooks.client.ts'
import { ProviderHealthStore } from '../src/client/health-store.ts'
import type { ModelsOperations } from '../src/client/operations.ts'
import { providerSearchRows } from '../src/client/index.ts'
import type { ModelCatalog } from '@squidharness/squid-api-remotes/client'
import {
  t, OPENAI_TARGET, openaiCopy, deepSeekCopy, menuOf, askRemove, removeThroughMenu, openKnown, expandRow,
  capacityInputs, DeepSeekConfig, DEFAULT_DEEPSEEK_MODELS, wireNamespaces, accountNamespace, remoteOk,
  remoteFail, scriptedFace, ctxWith, operationsWith, cardSeatCalls, mountFace, mountSection, mountFirstRun,
  mountDeepSeekCard,
} from './models-page.client.tsx'

afterEach(cleanup)

describe('ModelsSection', () => {
  it('waits for the current snapshot when a setup surface remounts during refresh', async () => {
    const { view, controller, face, mirror, mutate } = await mountFirstRun()
    view.unmount()
    const before = controller.store.getSnapshot().namespaces.get('llm-deepseek')!
    mirror.acceptView({
      ...before,
      value: { apiKeyEnv: 'DEEPSEEK_API_KEY', baseURL: 'https://current.example', models: DEFAULT_DEEPSEEK_MODELS },
      user: { baseURL: 'https://current.example' },
      revision: 1,
    })
    const read = Promise.withResolvers<RemoteResult<Record<string, CredentialInfo>>>()
    const started = Promise.withResolvers<undefined>()
    face.credentials.describe.mockImplementationOnce(() => { started.resolve(undefined); return read.promise })
    let refreshing: Promise<void> | undefined
    try {
      await act(async () => { refreshing = controller.load(); await started.promise })
      expect(controller.store.getSnapshot().namespaces.get('llm-deepseek')?.revision).toBe(0)
      render(<ModelsSection
        controller={controller}
        useSnapshot={bindSnapshotSelector(controller.store)}
        {...pageHooks()}
        operations={operationsWith(face)}
        schema={settingsSchema}
        t={t}
        renderSlot={() => null}
      />)
      expect(screen.getByRole('heading', { name: en.title })).toBeTruthy()
      expect(screen.queryByLabelText(en.keyInput)).toBeNull()
      expect(screen.queryByRole('button', { name: en.add })).toBeNull()
    } finally {
      await act(async () => { read.resolve(remoteOk({})); await refreshing })
    }
    await screen.findByLabelText(en.keyInput)
    fireEvent.click(screen.getByText(en.customized))
    const url = screen.getByLabelText<HTMLInputElement>(en.baseUrl)
    expect(url.value).toBe('https://current.example')
    fireEvent.change(url, { target: { value: 'https://next.example' } })
    fireEvent.click(screen.getByRole('button', { name: en.apply }))
    await waitFor(() => { expect(mutate).toHaveBeenCalledWith(
      'llm-deepseek', [{ op: 'set', path: ['baseURL'], value: 'https://next.example' }], 1,
    ) })
    await screen.findByRole('status')
  })

  it('waits for the current snapshot before remounting setup after a failed page load', async () => {
    const { controller, face, mirror, mutate } = await mountFirstRun()
    const oldKey = screen.getByLabelText<HTMLInputElement>(en.keyInput)
    fireEvent.change(oldKey, { target: { value: 'sk-discarded-on-error' } })
    face.llm.listProviders.mockResolvedValueOnce(remoteFail('directory unavailable', 'gateway/internal'))
    await act(async () => { await controller.load() })
    expect(screen.queryByLabelText(en.keyInput)).toBeNull()
    expect(screen.getByText(`${en.loadFailed}: directory unavailable`)).toBeTruthy()
    const before = controller.store.getSnapshot().namespaces.get('llm-deepseek')!
    mirror.acceptView({
      ...before,
      value: { apiKeyEnv: 'DEEPSEEK_API_KEY', baseURL: 'https://recovered.example', models: DEFAULT_DEEPSEEK_MODELS },
      user: { baseURL: 'https://recovered.example' },
      revision: 2,
    })
    const read = Promise.withResolvers<RemoteResult<Record<string, CredentialInfo>>>()
    const started = Promise.withResolvers<undefined>()
    const describe = face.credentials.describe.getMockImplementation()!
    face.credentials.describe.mockImplementation((refs) => {
      if (refs.length > 1) { started.resolve(undefined); return read.promise }
      return describe(refs)
    })
    const load = vi.spyOn(controller, 'load')
    try {
      fireEvent.click(screen.getByRole('button', { name: en.retry }))
      await act(async () => { await started.promise })
      expect(load).toHaveBeenCalledOnce()
      expect(controller.store.getSnapshot()).toMatchObject({ status: 'loading' })
      expect(controller.store.getSnapshot().namespaces.get('llm-deepseek')?.revision).toBe(0)
      expect(screen.getByRole('heading', { name: en.title })).toBeTruthy()
      expect(screen.queryByLabelText(en.keyInput)).toBeNull()
    } finally {
      await act(async () => { read.resolve(remoteOk({})); await load.mock.results[0]?.value })
      load.mockRestore()
    }
    const key = await screen.findByLabelText<HTMLInputElement>(en.keyInput)
    expect(key).not.toBe(oldKey)
    expect(key.value).toBe('')
    fireEvent.click(screen.getByText(en.customized))
    const url = screen.getByLabelText<HTMLInputElement>(en.baseUrl)
    expect(url.value).toBe('https://recovered.example')
    fireEvent.change(url, { target: { value: 'https://after-retry.example' } })
    fireEvent.click(screen.getByRole('button', { name: en.apply }))
    await waitFor(() => { expect(mutate).toHaveBeenCalledWith(
      'llm-deepseek', [{ op: 'set', path: ['baseURL'], value: 'https://after-retry.example' }], 2,
    ) })
    await screen.findByRole('status')
  })

  it('preserves a mounted setup draft while its current refresh is pending', async () => {
    const { controller, face } = await mountFirstRun()
    const key = screen.getByLabelText<HTMLInputElement>(en.keyInput)
    fireEvent.change(key, { target: { value: 'sk-unsaved-setup-draft' } })
    const read = Promise.withResolvers<RemoteResult<Record<string, CredentialInfo>>>()
    face.credentials.describe.mockImplementationOnce(() => read.promise)
    let refreshing: Promise<void> | undefined
    try {
      act(() => { refreshing = controller.load() })
      expect(screen.getByLabelText(en.keyInput)).toBe(key)
      expect(key.value).toBe('sk-unsaved-setup-draft')
    } finally {
      await act(async () => { read.resolve(remoteOk({})); await refreshing })
    }
    expect(screen.getByLabelText(en.keyInput)).toBe(key)
    expect(key.value).toBe('sk-unsaved-setup-draft')
  })

  it('checks current readiness before opening an editor and preserves an open draft during refresh', async () => {
    const { controller } = await mountSection()
    const edit = screen.getByRole('button', { name: deepSeekCopy(en.editProvider) })
    const ready = controller.store.getSnapshot()
    const snapshot = vi.spyOn(controller.store, 'getSnapshot').mockReturnValue({ ...ready, status: 'loading' })
    try {
      fireEvent.click(edit)
      expect(screen.queryByLabelText(en.keyInput)).toBeNull()
    } finally {
      snapshot.mockRestore()
    }
    fireEvent.click(edit)
    const key = await screen.findByLabelText(en.keyInput)
    fireEvent.change(key, { target: { value: 'sk-unsaved-draft' } })
    act(() => { controller.store.update((state) => { state.status = 'loading' }) })
    expect((key as HTMLInputElement).value).toBe('sk-unsaved-draft')
    expect((edit as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(edit)
    expect(screen.queryByLabelText(en.keyInput)).toBeNull()
    expect((edit as HTMLButtonElement).disabled).toBe(true)
  })

  it('checks current readiness before adding or starting removal from rendered rows', async () => {
    const { controller, mutate, unset } = await mountSection()
    const add = screen.getByRole('button', { name: en.add })
    const ready = controller.store.getSnapshot()
    const snapshot = vi.spyOn(controller.store, 'getSnapshot').mockReturnValue({ ...ready, status: 'loading' })
    try {
      fireEvent.click(add)
      removeThroughMenu(OPENAI_TARGET)
      expect(screen.queryByRole('list', { name: en.addTitle })).toBeNull()
      expect(screen.getByText('openai')).toBeTruthy()
      expect(screen.queryByText(openaiCopy(en.removedProvider))).toBeNull()
      expect(mutate).not.toHaveBeenCalled()
      expect(unset).not.toHaveBeenCalled()
    } finally {
      snapshot.mockRestore()
    }
    fireEvent.click(add)
    expect(screen.getByRole('list', { name: en.addTitle })).toBeTruthy()
  })

  it('blocks new Add and Remove actions while a joined refresh retains an open add draft', async () => {
    const { controller, face } = await mountSection()
    const add = screen.getByRole<HTMLButtonElement>('button', { name: en.add })
    const remove = menuOf(OPENAI_TARGET)
    const read = Promise.withResolvers<RemoteResult<Record<string, CredentialInfo>>>()
    face.credentials.describe.mockImplementationOnce(() => read.promise)
    let refreshing: Promise<void> | undefined
    try {
      act(() => { refreshing = controller.load() })
      expect(add.disabled).toBe(true)
      expect(remove.disabled).toBe(true)
      expect(screen.getByText('openai')).toBeTruthy()
      fireEvent.click(add)
      fireEvent.click(remove)
      expect(screen.queryByRole('list', { name: en.addTitle })).toBeNull()
      expect(screen.queryByRole('menu')).toBeNull()
    } finally {
      await act(async () => {
        read.resolve(remoteOk({ OPENAI_API_KEY: { configured: true, writable: true } }))
        await refreshing
      })
    }
    fireEvent.click(add)
    fireEvent.click(screen.getByRole('button', { name: 'anthropic' }))
    const key = await screen.findByLabelText<HTMLInputElement>(en.keyInput)
    fireEvent.change(key, { target: { value: 'sk-unsaved-add-draft' } })
    act(() => { controller.store.update((state) => { state.status = 'loading' }) })
    expect(key.value).toBe('sk-unsaved-add-draft')
    fireEvent.click(screen.getByRole('button', { name: en.cancel }))
    expect(screen.queryByLabelText(en.keyInput)).toBeNull()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.add }).disabled).toBe(true)
  })

  it('waits for saved credential confirmation before removing its managed key', async () => {
    const configured = new Set(['DEEPSEEK_API_KEY'])
    const set = vi.fn((ref: string) => { configured.add(ref); return Promise.resolve(remoteOk(undefined)) })
    const scripted = scriptedFace({ set })
    const read = Promise.withResolvers<RemoteResult<Record<string, CredentialInfo>>>()
    const started = Promise.withResolvers<undefined>()
    let holdJoin = false
    const answer = (refs: string[]): RemoteResult<Record<string, CredentialInfo>> => remoteOk(
      Object.fromEntries(refs.map(ref => [ref, { configured: configured.has(ref), writable: true }])),
    )
    scripted.face.credentials.describe.mockImplementation((refs: string[]) => {
      if (holdJoin && refs.length > 1) { started.resolve(undefined); return read.promise }
      return Promise.resolve(answer(refs))
    })
    const { controller, unset, mutate, view } = await mountFace(scripted)
    fireEvent.click(screen.getByRole('button', { name: openaiCopy(en.editProvider) }))
    const key = await screen.findByLabelText<HTMLInputElement>(en.keyInput)
    fireEvent.change(key, { target: { value: 'sk-new-managed-key' } })
    holdJoin = true
    try {
      fireEvent.click(screen.getByRole('button', { name: en.apply }))
      await act(async () => { await started.promise })
      expect(configured.has('OPENAI_API_KEY')).toBe(true)
      expect(controller.store.getSnapshot().rows.find(row => row.entry.provider === 'openai')?.credential?.configured).toBe(false)
      expect(menuOf(OPENAI_TARGET).disabled).toBe(true)
      holdJoin = false
      await act(async () => { read.resolve(answer(['DEEPSEEK_API_KEY', 'OPENAI_API_KEY'])) })
      await screen.findByText(openaiCopy(en.savedProvider))
      const dialog = askRemove(OPENAI_TARGET)
      expect(dialog.textContent).toContain(openaiCopy(en.deleteDescriptionWithCredential))
      fireEvent.click(within(dialog).getByRole('button', { name: en.deleteConfirm }))
      expect(unset).not.toHaveBeenCalled()
      // Leaving the page ends the undo window, which is when the removal writes.
      view.unmount()
      await waitFor(() => { expect(unset).toHaveBeenCalledWith('OPENAI_API_KEY') })
      await waitFor(() => { expect(mutate).toHaveBeenCalledTimes(1) })
    } finally {
      holdJoin = false
      await act(async () => { read.resolve(answer(['DEEPSEEK_API_KEY', 'OPENAI_API_KEY'])) })
    }
  })

  it('hides the add action when no settings namespace can open an editor', async () => {
    const scripted = scriptedFace()
    scripted.face.settings.describe.mockResolvedValue(remoteOk({ writable: true, hasDocument: false, namespaces: [] }))
    await mountFace(scripted)
    expect(screen.queryByRole('button', { name: en.add })).toBeNull()
  })

  it('offers only providers whose settings namespace can open an editor', async () => {
    const scripted = scriptedFace()
    scripted.face.settings.describe.mockResolvedValue(remoteOk({
      writable: true, hasDocument: false,
      namespaces: wireNamespaces().filter(view => view.ns !== 'llm-pi-ai'),
    }))
    await mountFace(scripted)
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    // Without the pi-ai namespace nothing can be hand-declared, so the grid
    // offers the known providers alone: no Other tile.
    const grid = screen.getByRole('list', { name: en.addTitle })
    expect(within(grid).queryByRole('button', { name: en.addOther })).toBeNull()
    expect(within(grid).queryByRole('button', { name: 'anthropic' })).toBeNull()
    expect(within(grid).getByRole('button', { name: 'plain' })).toBeTruthy()
  })

  it('shows a catalog diagnostic while keeping the provider editable', async () => {
    const scripted = scriptedFace()
    const failure = 'llm-pi-ai: provider "openai" model "111" needs an api'
    scripted.face.llm.listConfigurableProviders.mockResolvedValue(remoteOk([
      { provider: 'openai', displayName: 'openai', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'openai'], error: failure },
    ]))
    await mountFace(scripted)
    expect(screen.getByRole('alert').textContent).toBe(failure)
    fireEvent.click(screen.getByRole('button', { name: openaiCopy(en.editProvider) }))
    expect(await screen.findByLabelText(en.keyInput)).toBeTruthy()
    expect(screen.getByRole('button', { name: en.add })).toBeTruthy()
  })

  it('renders nothing before the slot injects its dependencies', () => {
    const uninjected = {} as ModelsSectionProps
    render(<ModelsSection {...uninjected} />)
    expect(document.body.textContent).toBe('')
  })

  it('shows a configuration diagnostic inside the first-run setup card', async () => {
    const scripted = scriptedFace()
    const failure = 'The provider configuration needs repair'
    scripted.face.llm.listProviders.mockResolvedValue(remoteOk([
      { id: 'deepseek-official', name: 'DeepSeek' },
    ]))
    scripted.face.llm.listConfigurableProviders.mockResolvedValue(remoteOk([
      { provider: 'deepseek-official', displayName: 'DeepSeek', settingsNs: 'llm-deepseek', settingsPath: [], error: failure },
    ]))
    scripted.face.credentials.describe.mockResolvedValue(remoteOk({
      DEEPSEEK_API_KEY: { configured: false, writable: true },
    }))
    await mountFace(scripted)

    const card = document.querySelector<HTMLElement>('[data-settings-row="provider:deepseek-official"]')!
    expect(within(card).getByRole('alert').textContent).toBe(failure)
    expect(within(card).getByLabelText(en.keyInput)).toBeTruthy()
    expect(within(card).queryByRole('button', { name: deepSeekCopy(en.editProvider) })).toBeNull()
  })

  it('dispatches the provider-card seat per rendered row, keyed by the owning namespace', async () => {
    const { renderSlot } = await mountSection()
    const cards = cardSeatCalls(renderSlot)
    expect(cards).toContainEqual(['openai', true, true, 'llm-pi-ai'])
    expect(cards).toContainEqual(['deepseek-official', true, false, 'llm-deepseek'])
    // The top and footer seats render once each, above and below the cards,
    // with the page's health facts and its unsaved-state reporter.
    const areas = renderSlot.mock.calls.filter(call => call[0] === 'settings.models.top' || call[0] === 'settings.models.footer')
    expect(areas.map(call => call[0])).toEqual(['settings.models.top', 'settings.models.footer'])
    expect(areas[0]![1]).toMatchObject({ health: {} })
    expect(typeof areas[1]![1]['setUnsaved']).toBe('function')
  })

  it('dispatches the provider-card seat inside the first-run setup card', async () => {
    const { renderSlot } = await mountFirstRun()
    expect(cardSeatCalls(renderSlot)).toContainEqual(['deepseek-official', true, false, 'llm-deepseek'])
  })

  it('dispatches the provider-card seat on the add-provider draft with its dormant row', async () => {
    const { renderSlot } = await mountSection()
    renderSlot.mockClear()
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    fireEvent.click(screen.getByRole('button', { name: 'anthropic' }))
    expect(cardSeatCalls(renderSlot)).toContainEqual(['anthropic', false, false, 'llm-pi-ai'])
  })

  it('derives the draft seat\'s key fact from the page\'s conventional reference', async () => {
    const scripted = scriptedFace()
    scripted.face.credentials.describe.mockImplementation((refs: string[]) => Promise.resolve(remoteOk(
      Object.fromEntries(refs.map(ref => [ref, {
        configured: ref === 'OPENAI_API_KEY' || ref === 'ANTHROPIC_API_KEY',
        writable: true,
      }])),
    )))
    const { renderSlot } = await mountFace(scripted)
    renderSlot.mockClear()
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    fireEvent.click(screen.getByRole('button', { name: 'anthropic' }))
    // The dormant row names no reference yet; the seat still reports the
    // derived ANTHROPIC_API_KEY the editor itself displays as configured.
    expect(cardSeatCalls(renderSlot)).toContainEqual(['anthropic', false, true, 'llm-pi-ai'])
  })

  it('skips the draft seat when a refresh drops the dormant row', async () => {
    const { renderSlot, face, controller } = await mountSection()
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    fireEvent.click(screen.getByRole('button', { name: 'anthropic' }))
    const directory = [
      { provider: 'deepseek-official', displayName: 'DeepSeek', settingsNs: 'llm-deepseek', settingsPath: [], active: true },
      { provider: 'openai', displayName: 'openai', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'openai'], active: true },
    ].map(({ active: _active, ...entry }) => entry)
    face.llm.listConfigurableProviders.mockImplementation(() => Promise.resolve(remoteOk(directory)))
    renderSlot.mockClear()
    await act(async () => { await controller.load() })
    // The draft's row is gone from the directory, so the card falls back to the grid and no seat renders for it.
    expect(screen.getByRole('list', { name: en.addTitle })).toBeTruthy()
    expect(cardSeatCalls(renderSlot).some(([provider]) => provider === 'anthropic')).toBe(false)
  })
  it('renders the unkeyed whole-section provider as an open setup card in the first-run posture', async () => {
    await mountFirstRun()
    // Nothing is reachable yet, and DeepSeek has no configured credential and
    // no stored apiKey → setup card.
    expect(screen.getByText('DeepSeek')).toBeTruthy()
    expect(screen.getByLabelText(en.keyInput)).toBeTruthy()
    expect(screen.getByText('openai')).toBeTruthy()
    expect(screen.queryByText('Active')).toBeNull()
    expect(screen.queryByText('Inactive')).toBeNull()
    expect(screen.getByText(en.add)).toBeTruthy()
  })

  it('leaves the unkeyed provider a plain row once another provider is usable', async () => {
    await mountSection()
    // openai's key is stored, so the user is not blocked and nothing on the
    // page opens itself over them.
    expect(screen.queryByLabelText(en.keyInput)).toBeNull()
    const configured = screen.getByRole('img', { name: en.credentialConfigured })
    expect(configured.getAttribute('title')).toBe(en.credentialConfigured)
    expect(configured.getAttribute('data-tone')).toBe('configured')
    expect(configured.getAttribute('data-glyph')).toBe('•')
    expect(configured.textContent).toBe('')
    expect(configured.closest('[data-settings-row]')?.textContent).toContain('openai')
    const missing = screen.getByRole('img', { name: en.credentialMissing })
    expect(missing.closest('[data-settings-row]')?.textContent).toContain('DeepSeek')
    // The card is still one click away.
    fireEvent.click(screen.getByRole('button', { name: deepSeekCopy(en.editProvider) }))
    expect(screen.getByLabelText(en.keyInput)).toBeTruthy()
  })

  it('marks only a confirmed missing reference and leaves native or unavailable state unmarked', async () => {
    const { face } = scriptedFace()
    face.credentials.describe.mockImplementation((refs: string[]) => Promise.resolve(remoteOk(
      Object.fromEntries(refs.map(ref => [ref, { configured: false, writable: true }])),
    )))
    const controller = new ModelsSettingsStore(ctxWith(face), settingsSchema, new SettingsDescribeMirror(ctxWith(face)))
    await controller.load()
    render(<ModelsSection
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
      {...pageHooks()}
      operations={operationsWith(face)}
      schema={settingsSchema}
      t={t}
      renderSlot={() => null}
    />)

    const missing = screen.getByRole('img', { name: en.credentialMissing })
    expect(missing.getAttribute('title')).toBe(en.credentialMissing)
    expect(missing.getAttribute('data-tone')).toBe('missing')
    expect(missing.getAttribute('data-glyph')).toBe('!')
    expect(missing.closest('[data-settings-row]')?.textContent).toContain('openai')
    expect(screen.queryByRole('img', { name: en.credentialConfigured })).toBeNull()
    expect(screen.getByText('zombie').closest('[data-settings-row]')?.querySelector('[role="img"]')).toBeNull()
  })

  it('turns the setup card into a row once the credential reports configured', async () => {
    const { face } = await mountFirstRun()
    face.credentials.describe.mockImplementation((refs: string[]) => Promise.resolve(remoteOk(
      Object.fromEntries(refs.map(ref => [ref, { configured: true, writable: true }])),
    )))
    const controller = new ModelsSettingsStore(ctxWith(face), settingsSchema, new SettingsDescribeMirror(ctxWith(face)))
    await controller.load()
    cleanup()
    render(<ModelsSection
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
      {...pageHooks()}
      operations={operationsWith(face)}
      schema={settingsSchema}
      t={t}
      renderSlot={() => null}
    />)
    // Now a row with an Edit button, not an open card.
    expect(screen.getAllByText(en.edit).length).toBeGreaterThan(1)
    expect(screen.queryByLabelText(en.keyInput)).toBeNull()
  })

  it('decides setup need from the joined credential state and the first-run posture', () => {
    const entry = { provider: 'p', displayName: 'p', settingsNs: 'llm-deepseek', settingsPath: [], active: true }
    const row = (credential: ProviderRow['credential']): ProviderRow => ({
      entry,
      configured: true,
      removable: false,
      apiKeyEnv: 'X',
      credential,
    })
    expect(needsSetup(row(undefined), false)).toBe(true)
    expect(needsSetup(row({ configured: true, writable: true }), false)).toBe(false)
    const nested = { ...row(undefined), entry: { ...entry, settingsPath: ['providers', 'x'] } }
    expect(needsSetup(nested, false)).toBe(false)
    // A user who can already reach some provider is not in the first-run
    // posture, so nothing on the page opens itself.
    expect(needsSetup(row(undefined), true)).toBe(false)
  })

  it('derives conventional credential references from route ids', () => {
    expect(deriveKeyRef('anthropic')).toBe('ANTHROPIC_API_KEY')
    expect(deriveKeyRef('minimax-cn')).toBe('MINIMAX_CN_API_KEY')
  })

  it('uses one stable provider identity in action copy', () => {
    const target = { provider: 'deepseek-official', displayName: 'DeepSeek' }
    expect(providerTargetLabel(target)).toBe('DeepSeek (deepseek-official)')
    expect(providerCopy(en.deleteTitle, target)).toBe('Remove DeepSeek (deepseek-official)?')
    expect(providerTargetLabel(OPENAI_TARGET)).toBe('openai')
  })

  it('names only changed fields instead of rebuilding the section', () => {
    expect(pathOps(['providers', 'openai'], { baseURL: 'https://old', reasoning: 'high' }, { reasoning: 'high' }))
      .toEqual([{ op: 'unset', path: ['providers', 'openai', 'baseURL'] }])
    expect(pathOps([], { b: 1 }, { b: 2, d: 3 }))
      .toEqual([{ op: 'set', path: ['b'], value: 2 }, { op: 'set', path: ['d'], value: 3 }])
    expect(pathOps([], undefined, {})).toEqual([])
    expect(pathOps([], { a: 1 }, { a: 1 })).toEqual([])
  })

  it('stores a typed key write-only from the setup card without touching settings', async () => {
    const { set, mutate, face } = await mountFirstRun()
    const key = screen.getByLabelText<HTMLInputElement>(en.keyInput)
    fireEvent.change(key, { target: { value: '  sk-live  ' } })
    fireEvent.click(screen.getByText(en.apply))
    await waitFor(() => { expect(set).toHaveBeenCalledWith('DEEPSEEK_API_KEY', 'sk-live') })
    expect(mutate).not.toHaveBeenCalled()
    // The saved key re-loads the join; the settings answer rides the shared
    // mirror, so the reload shows as a directory read rather than a describe.
    await waitFor(() => { expect(face.llm.listProviders.mock.calls.length).toBeGreaterThan(1) })
    expect((await screen.findByRole('status')).textContent).toBe(
      providerCopy(en.savedProvider, { provider: 'deepseek-official', displayName: 'DeepSeek' }),
    )
    fireEvent.click(screen.getByText(en.add))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('reuses the provider editor as a required credential-only onboarding form', async () => {
    let finishSet: ((response: { ok: true; value: undefined }) => void) | undefined
    const set = vi.fn(() => new Promise<{ ok: true; value: undefined }>((resolve) => {
      finishSet = resolve
    }))
    const { face, mutate } = scriptedFace({ set })
    const onClose = vi.fn()
    const { ProviderEditor } = await import('../src/client/ProviderEditor.tsx')

    render(<ProviderEditor
      provider="deepseek-official"
      displayName="DeepSeek"
      hideTitle
      namespace={wireNamespaces()[0]!}
      schema={settingsSchema}
      settingsPath={[]}
      operations={operationsWith(face)}
      t={t}
      readOnly={false}
      credentialOnly
      credentialRequired
      autoFocusCredential
      cancelLabelKey="onboardingLater"
      submitLabelKey="onboardingSave"
      submitBusyLabelKey="onboardingSaving"
      onClose={onClose}
    />)

    const key = screen.getByLabelText<HTMLInputElement>(en.keyInput)
    const save = screen.getByText<HTMLButtonElement>(en.onboardingSave)
    expect(document.activeElement).toBe(key)
    expect(key.required).toBe(true)
    expect(save.disabled).toBe(true)
    expect(screen.getByText(en.onboardingLater)).toBeTruthy()
    expect(screen.queryByText(en.customized)).toBeNull()
    expect(screen.queryByLabelText(en.baseUrl)).toBeNull()

    fireEvent.change(key, { target: { value: '   ' } })
    expect(screen.getByText(en.keyRequired)).toBeTruthy()
    expect(key.getAttribute('aria-invalid')).toBe('true')
    expect(save.disabled).toBe(true)

    fireEvent.change(key, { target: { value: '  sk-onboarding  ' } })
    expect(screen.queryByText(en.keyRequired)).toBeNull()
    expect(save.disabled).toBe(false)
    fireEvent.click(save)

    expect(await screen.findByText(en.onboardingSaving)).toBeTruthy()
    expect(set).toHaveBeenCalledWith('DEEPSEEK_API_KEY', 'sk-onboarding')
    expect(mutate).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    if (finishSet === undefined) throw new Error('credential write did not start')
    await act(async () => {
      finishSet?.(remoteOk(undefined))
      await Promise.resolve()
    })
    expect(onClose).toHaveBeenCalledWith(true)
  })

  it('applies customized deepseek fields as path ops', async () => {
    const { mutate } = await mountDeepSeekCard({
      mutate: vi.fn(() => Promise.resolve(remoteOk(wireNamespaces()[0]))),
    })
    fireEvent.click(screen.getByText(en.customized))
    const baseURL = screen.getByLabelText<HTMLInputElement>(en.baseUrl)
    // The deepseek placeholder is pinned to the public endpoint, not the
    // effective value (which may reflect a launch-environment override).
    expect(baseURL.placeholder).toBe('https://api.deepseek.com/anthropic')
    fireEvent.change(baseURL, { target: { value: 'https://next2' } })
    fireEvent.click(screen.getByText(en.apply))
    await waitFor(() => { expect(mutate).toHaveBeenCalledTimes(1) })
    // Only the field that actually changed: reasoningEffort was already
    // 'high' in the loaded profile, so it produces no op.
    expect(mutate.mock.calls[0]).toEqual([
      'llm-deepseek',
      [{ op: 'set', path: ['baseURL'], value: 'https://next2' }],
      0,
    ])
  })

  it('materializes inherited models and adds an arbitrary DeepSeek id', async () => {
    const { mutate } = await mountDeepSeekCard({
      mutate: vi.fn(() => Promise.resolve(remoteOk(wireNamespaces()[0]))),
    })
    fireEvent.click(screen.getByText(en.customized))
    expect(screen.getByText(en.modelsInherited)).toBeTruthy()
    expect(screen.getAllByLabelText(new RegExp(en.modelId)).map(input => (input as HTMLInputElement).value))
      .toEqual(['deepseek-v4-flash', 'deepseek-v4-pro'])

    fireEvent.click(screen.getByText(en.addModel))
    const ids = screen.getAllByLabelText(new RegExp(en.modelId))
    const names = screen.getAllByLabelText(new RegExp(en.modelName))
    expandRow(3)
    fireEvent.change(ids[2] as HTMLInputElement, { target: { value: 'private-preview' } })
    fireEvent.change(names[2] as HTMLInputElement, { target: { value: 'Private Preview' } })
    // Only row 3 is open, so its capacity is addressed by its own label.
    fireEvent.change(screen.getByLabelText(`${en.contextWindow} 3`), { target: { value: '131072' } })
    fireEvent.click(within(screen.getByRole('group', { name: `${en.modelInputTypes} 3` })).getByRole('checkbox', { name: en.modelInputImage }))
    fireEvent.click(screen.getByText(en.apply))

    await waitFor(() => { expect(mutate).toHaveBeenCalledTimes(1) })
    expect(mutate.mock.calls[0]).toEqual([
      'llm-deepseek',
      [{
        op: 'set',
        path: ['models'],
        value: [
          ...DEFAULT_DEEPSEEK_MODELS,
          { id: 'private-preview', name: 'Private Preview', contextWindow: 131_072, inputModalities: ['text', 'image'] },
        ],
      }],
      0,
    ])
  })

  it('edits the DeepSeek endpoint and credential without a protocol selection', async () => {
    const namespace: SettingsNamespaceView = {
      ...wireNamespaces()[0]!,
      ns: 'llm-deepseek',
      value: { apiKeyEnv: 'DEEPSEEK_API_KEY', models: DEFAULT_DEEPSEEK_MODELS },
      user: {},
    }
    const { face, mutate, set } = scriptedFace({
      mutate: vi.fn(() => Promise.resolve(remoteOk(namespace))),
    })
    const { ProviderEditor } = await import('../src/client/ProviderEditor.tsx')
    render(<ProviderEditor
      provider="deepseek-official"
      displayName="DeepSeek"
      namespace={namespace}
      schema={settingsSchema}
      settingsPath={[]}
      operations={operationsWith(face)}
      t={t}
      readOnly={false}
      onClose={vi.fn()}
    />)
    fireEvent.click(screen.getByText(en.customized))
    expect(screen.getByLabelText<HTMLInputElement>(en.baseUrl).placeholder)
      .toBe('https://api.deepseek.com/anthropic')
    expect(screen.queryByLabelText(en.customApi)).toBeNull()
    expect(screen.getByText(en.deepSeekEndpointHint)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(en.keyInput), { target: { value: 'sk-messages-test' } })
    fireEvent.change(screen.getByLabelText(en.baseUrl), { target: { value: 'https://messages.example/anthropic' } })
    fireEvent.change(screen.getByLabelText(`${en.modelName} 1`), { target: { value: 'Messages Flash' } })
    fireEvent.click(screen.getByText(en.apply))
    await waitFor(() => { expect(set).toHaveBeenCalledWith('DEEPSEEK_API_KEY', 'sk-messages-test') })
    expect(mutate.mock.calls).toEqual([[
      'llm-deepseek',
      [
        { op: 'set', path: ['baseURL'], value: 'https://messages.example/anthropic' },
        { op: 'set', path: ['models'], value: [
          { ...DEFAULT_DEEPSEEK_MODELS[0], name: 'Messages Flash' },
          DEFAULT_DEEPSEEK_MODELS[1],
        ] },
      ],
      0,
    ]])
  })

  it('rejects duplicate DeepSeek model ids before writing', async () => {
    const { mutate } = await mountDeepSeekCard()
    fireEvent.click(screen.getByText(en.customized))
    fireEvent.click(screen.getByText(en.addModel))
    const ids = screen.getAllByLabelText(new RegExp(en.modelId))
    fireEvent.change(ids[2] as HTMLInputElement, { target: { value: 'deepseek-v4-flash' } })
    fireEvent.click(screen.getByText(en.apply))

    await screen.findByText(`Model 3: ${en.modelIdDuplicate}`)
    expect(mutate).not.toHaveBeenCalled()
  })

  it('validates every adapter-owned model catalog invariant', () => {
    expect(modelDrafts(undefined)).toEqual([])
    expect(modelDrafts([null, 'bad', { id: 'ok' }])).toEqual([{}, {}, { id: 'ok' }])
    expect(validateDeepSeekModels([{}])).toEqual({ index: 0, key: 'modelIdRequired' })
    expect(validateDeepSeekModels([{ id: 'same' }, { id: 'same' }]))
      .toEqual({ index: 1, key: 'modelIdDuplicate' })
    expect(validateDeepSeekModels([{ id: 'model', name: '' }]))
      .toEqual({ index: 0, key: 'modelNameInvalid' })
    expect(validateDeepSeekModels([{ id: 'model', contextWindow: null }]))
      .toEqual({ index: 0, key: 'modelContextInvalid' })
    expect(validateDeepSeekModels([{ id: 'model', contextWindow: 1.5 }]))
      .toEqual({ index: 0, key: 'modelContextInvalid' })
    expect(validateDeepSeekModels([{ id: 'model', contextWindow: 0 }]))
      .toEqual({ index: 0, key: 'modelContextInvalid' })
    expect(validateDeepSeekModels([{ id: 'model', contextWindow: 1 }])).toBeUndefined()
    expect(validateDeepSeekModels([{ id: 'model', maxTokens: null }]))
      .toEqual({ index: 0, key: 'modelMaxTokensInvalid' })
    expect(validateDeepSeekModels([{ id: 'model', maxTokens: 1.5 }]))
      .toEqual({ index: 0, key: 'modelMaxTokensInvalid' })
    expect(validateDeepSeekModels([{ id: 'model', maxTokens: 0 }]))
      .toEqual({ index: 0, key: 'modelMaxTokensInvalid' })
    expect(validateDeepSeekModels([{ id: 'model', maxTokens: 8192 }])).toBeUndefined()
  })

  it('reads context windows written as counts, thousands, or millions', () => {
    expect(parseCapacity('')).toBeUndefined()
    expect(parseCapacity('   ')).toBeUndefined()
    expect(parseCapacity('131072')).toBe(131_072)
    expect(parseCapacity(' 256K ')).toBe(256_000)
    expect(parseCapacity('256k')).toBe(256_000)
    expect(parseCapacity('1M')).toBe(1_000_000)
    expect(parseCapacity('1m')).toBe(1_000_000)
    // 1M is 1000K, not 1024K: capacities are quoted in decimal.
    expect(parseCapacity('1M')).toBe(parseCapacity('1000K'))
    // 2.3 * 1e6 is a few ULPs high in binary floating point; an integral
    // intent must not become a fractional count the validator rejects.
    expect(parseCapacity('2.3M')).toBe(2_300_000)
    expect(Number.isInteger(parseCapacity('1.5M'))).toBe(true)
    // A genuinely fractional count survives as one, for the validator to reject.
    expect(parseCapacity('0.0001K')).toBeCloseTo(0.1)
    expect(parseCapacity('abc')).toBeNaN()
    expect(parseCapacity('1G')).toBeNaN()
    expect(parseCapacity('1M1')).toBeNaN()
  })

  it('spells a stored count in the shortest form that round-trips', () => {
    expect(formatCapacity(1_000_000)).toBe('1M')
    expect(formatCapacity(256_000)).toBe('256K')
    expect(formatCapacity(1_500_000)).toBe('1500K')
    expect(formatCapacity(131_072)).toBe('131072')
    // Values the validator will reject are shown as-is rather than dressed up.
    expect(formatCapacity(Number.NaN)).toBe('NaN')
    expect(formatCapacity(0)).toBe('0')
    for (const text of ['1M', '256K', '131072', '1500K']) {
      expect(formatCapacity(parseCapacity(text) as number)).toBe(text)
    }
  })

  it('accepts a suffixed context window and stores the plain count', async () => {
    const { mutate } = await mountDeepSeekCard({
      mutate: vi.fn(() => Promise.resolve(remoteOk(wireNamespaces()[0]))),
    })
    fireEvent.click(screen.getByText(en.customized))
    expandRow(1)
    expandRow(2)
    const windows = capacityInputs(en.contextWindow)
    // The inherited 1000000 reads back short.
    expect((windows[0] as HTMLInputElement).value).toBe('1M')

    // Keystrokes stay verbatim while the row has focus, so typing `1000` does
    // not rewrite itself to `1K` mid-word.
    fireEvent.change(windows[0] as HTMLInputElement, { target: { value: '1000' } })
    expect((windows[0] as HTMLInputElement).value).toBe('1000')
    fireEvent.change(windows[0] as HTMLInputElement, { target: { value: '1000K' } })
    expect((windows[0] as HTMLInputElement).value).toBe('1000K')
    // Blur settles the row to the canonical spelling of the same count.
    fireEvent.blur(windows[0] as HTMLInputElement)
    expect((windows[0] as HTMLInputElement).value).toBe('1M')

    fireEvent.change(windows[1] as HTMLInputElement, { target: { value: '256K' } })
    fireEvent.blur(windows[1] as HTMLInputElement)
    fireEvent.click(screen.getByText(en.apply))

    await waitFor(() => { expect(mutate).toHaveBeenCalledTimes(1) })
    expect(mutate.mock.calls[0]).toEqual([
      'llm-deepseek',
      [{
        op: 'set',
        path: ['models'],
        value: [
          { ...DEFAULT_DEEPSEEK_MODELS[0], contextWindow: 1_000_000 },
          { ...DEFAULT_DEEPSEEK_MODELS[1], contextWindow: 256_000 },
        ],
      }],
      0,
    ])
  })

  it('keeps unreadable context-window text on screen and refuses the write', async () => {
    const { mutate } = await mountDeepSeekCard()
    fireEvent.click(screen.getByText(en.customized))
    expandRow(1)
    expandRow(2)
    const windows = capacityInputs(en.contextWindow)
    fireEvent.change(windows[0] as HTMLInputElement, { target: { value: '1 gazillion' } })
    // Blurring a row that is not the edited one leaves the buffer alone.
    fireEvent.blur(windows[1] as HTMLInputElement)
    fireEvent.blur(windows[0] as HTMLInputElement)
    // The text the user typed is still there to correct.
    expect((windows[0] as HTMLInputElement).value).toBe('1 gazillion')

    fireEvent.click(screen.getByText(en.apply))
    await screen.findByText(`Model 1: ${en.modelContextInvalid}`)
    expect(mutate).not.toHaveBeenCalled()
  })

  it.each([
    ['the schema default', undefined],
    ['the composition entry', { models: [{ id: 'pinned-by-deployment' }] }],
  ])('restores %s the moment the override is dropped, not after a reload', async (_label, base) => {
    // The regression: reset read the EFFECTIVE value, which still carries the
    // stored override until the unset is applied — so the rows did not change
    // and the catalog only looked restored after reopening the card.
    const { face } = scriptedFace()
    const stored = { models: [{ id: 'user-only-model', name: 'User Only' }] }
    const overridden: SettingsNamespaceView = {
      ns: 'llm-deepseek',
      schema: JSON.parse(JSON.stringify(DeepSeekConfig.toJSON())) as JsonValue,
      value: { ...stored, defaultContextWindow: 1_000_000 },
      ...base === undefined ? {} : { base },
      user: stored,
      autoGenerate: true, applies: 'live',
      secrets: [],
      revision: 0,
    }
    const { ProviderEditor } = await import('../src/client/ProviderEditor.tsx')
    render(<ProviderEditor
      provider="deepseek-official"
      displayName="DeepSeek"
      namespace={overridden}
      schema={settingsSchema}
      settingsPath={[]}
      operations={operationsWith(face)}
      t={t}
      readOnly={false}
      onClose={() => {}}
    />)
    fireEvent.click(screen.getByText(en.customized))
    expect(screen.getByText(en.modelsCustomized)).toBeTruthy()
    expect(screen.getAllByLabelText(new RegExp(en.modelId)).map(input => (input as HTMLInputElement).value))
      .toEqual(['user-only-model'])

    fireEvent.click(screen.getByText(en.resetModels))

    expect(screen.getByText(en.modelsInherited)).toBeTruthy()
    expect(screen.getAllByLabelText(new RegExp(en.modelId)).map(input => (input as HTMLInputElement).value))
      .toEqual(base === undefined ? ['deepseek-v4-flash', 'deepseek-v4-pro'] : ['pinned-by-deployment'])
  })

  it('keeps every row\'s unreadable text, not just the last one edited', async () => {
    // The regression: one active buffer meant editing a second row displaced
    // the first, which then fell back to rendering its stored NaN as `NaN` —
    // losing the text the user was told they could still correct.
    await mountDeepSeekCard()
    fireEvent.click(screen.getByText(en.customized))
    expandRow(1)
    expandRow(2)
    const windows = capacityInputs(en.contextWindow)
    fireEvent.change(windows[0] as HTMLInputElement, { target: { value: 'not a number' } })
    fireEvent.blur(windows[0] as HTMLInputElement)
    fireEvent.change(windows[1] as HTMLInputElement, { target: { value: '2M' } })

    expect((windows[0] as HTMLInputElement).value).toBe('not a number')
    expect((windows[1] as HTMLInputElement).value).toBe('2M')
  })

  it('re-keys the typed text around a removed row', async () => {
    await mountDeepSeekCard()
    fireEvent.click(screen.getByText(en.customized))
    const windows = (): HTMLInputElement[] => capacityInputs(en.contextWindow)
    const removeRow = (at: number): void => {
      fireEvent.click(screen.getAllByLabelText(new RegExp(en.removeModel))[at] as HTMLElement)
    }
    // Three rows, with text parked on the outer two.
    fireEvent.click(screen.getByText(en.addModel))
    expandRow(1)
    expandRow(2)
    expandRow(3)
    fireEvent.change(windows()[0] as HTMLInputElement, { target: { value: 'top text' } })
    fireEvent.blur(windows()[0] as HTMLInputElement)
    fireEvent.change(windows()[2] as HTMLInputElement, { target: { value: 'bottom text' } })
    fireEvent.blur(windows()[2] as HTMLInputElement)

    // Dropping the middle row leaves the row above untouched and carries the
    // row below down with its own text, rather than stranding it.
    removeRow(1)
    expect(windows()).toHaveLength(2)
    expect((windows()[0] as HTMLInputElement).value).toBe('top text')
    expect((windows()[1] as HTMLInputElement).value).toBe('bottom text')

    // Dropping a row that holds text takes that text with it; the survivor
    // keeps its own rather than inheriting the deleted row's.
    removeRow(0)
    expect(windows()).toHaveLength(1)
    expect((windows()[0] as HTMLInputElement).value).toBe('bottom text')
  })

  it('drops the typed text when reset replaces the rows it annotated', async () => {
    // The regression: reset removed the override but left the buffer, so an
    // inherited row displayed text no settings layer stores — and because an
    // unreadable buffer never settles, it stayed there indefinitely.
    const { mutate } = await mountDeepSeekCard({
      mutate: vi.fn(() => Promise.resolve(remoteOk(wireNamespaces()[0]))),
    })
    fireEvent.click(screen.getByText(en.customized))
    expandRow(1)
    const windows = capacityInputs(en.contextWindow)
    fireEvent.change(windows[0] as HTMLInputElement, { target: { value: 'garbage' } })
    fireEvent.blur(windows[0] as HTMLInputElement)
    fireEvent.click(screen.getByText(en.resetModels))

    // Reset collapses every row, so the restored capacity needs opening again.
    expandRow(1)
    const restored = capacityInputs(en.contextWindow)
    expect((restored[0] as HTMLInputElement).value).toBe('1M')

    // Reset put the draft back where it started, so Apply writes nothing at
    // all rather than persisting whatever the stale text had parsed to.
    fireEvent.click(screen.getByText(en.apply))
    await waitFor(() => { expect(screen.queryByText(en.apply)).toBeNull() })
    expect(mutate).not.toHaveBeenCalled()
  })

  it('edits an output cap per model and carries its text across a removal', async () => {
    const { mutate } = await mountDeepSeekCard({
      mutate: vi.fn(() => Promise.resolve(remoteOk(wireNamespaces()[0]))),
    })
    fireEvent.click(screen.getByText(en.customized))
    expandRow(1)
    expandRow(2)
    // The profile's own cap is the placeholder both rows inherit.
    expect(capacityInputs(en.maxTokens).map(input => input.placeholder)).toEqual(['256K', '256K'])

    fireEvent.change(screen.getByLabelText(`${en.maxTokens} 2`), { target: { value: '64K' } })
    fireEvent.blur(screen.getByLabelText(`${en.maxTokens} 2`))
    expect(screen.getByLabelText<HTMLInputElement>(`${en.maxTokens} 2`).value).toBe('64K')

    // Dropping the row above carries the cap text down with its own row.
    fireEvent.click(screen.getAllByLabelText(new RegExp(en.removeModel))[0] as HTMLElement)
    expect(screen.getByLabelText<HTMLInputElement>(`${en.maxTokens} 1`).value).toBe('64K')
    // The disclosure closes on a second press.
    expandRow(1)
    expect(screen.queryByLabelText(`${en.maxTokens} 1`)).toBeNull()

    fireEvent.click(screen.getByText(en.apply))
    await waitFor(() => { expect(mutate).toHaveBeenCalledTimes(1) })
    expect(mutate.mock.calls[0]).toEqual([
      'llm-deepseek',
      [{
        op: 'set',
        path: ['models'],
        value: [{ ...DEFAULT_DEEPSEEK_MODELS[1], maxTokens: 64_000 }],
      }],
      0,
    ])
  })

  it('settles a pasted id and refuses whitespace that would never match', async () => {
    await mountDeepSeekCard()
    fireEvent.click(screen.getByText(en.customized))
    const ids = screen.getAllByLabelText<HTMLInputElement>(new RegExp(en.modelId))
    fireEvent.change(ids[0] as HTMLInputElement, { target: { value: '  deepseek-v4-flash  ' } })
    fireEvent.blur(ids[0] as HTMLInputElement)
    expect((ids[0] as HTMLInputElement).value).toBe('deepseek-v4-flash')
    // A settled id needs no second trim.
    fireEvent.blur(ids[0] as HTMLInputElement)
    expect((ids[0] as HTMLInputElement).value).toBe('deepseek-v4-flash')

    // An id that is only whitespace is as absent as an empty one, and a padded
    // id is a duplicate of its trimmed twin.
    expect(validateDeepSeekModels([{ id: '   ' }])).toEqual({ index: 0, key: 'modelIdRequired' })
    expect(validateDeepSeekModels([{ id: 'model' }, { id: 'model ' }]))
      .toEqual({ index: 1, key: 'modelIdDuplicate' })
  })

  it('renders malformed draft fallbacks without inventing catalog values', () => {
    render(<DeepSeekModelsEditor
      models={[{}]}
      overridden={false}
      defaultContextWindow={undefined}
      defaultMaxTokens={undefined}
      t={t}
      disabled={true}
      onChange={vi.fn()}
      onReset={vi.fn()}
    />)
    expect(screen.getByLabelText<HTMLInputElement>(`${en.modelId} 1`).value).toBe('')
    expandRow(1)
    expect(screen.getByLabelText<HTMLInputElement>(`${en.contextWindow} 1`).placeholder)
      .toBe(en.contextWindowPlaceholder)
    expect(screen.getByLabelText<HTMLInputElement>(`${en.maxTokens} 1`).placeholder)
      .toBe(en.maxTokensPlaceholder)
  })

  it('can empty and reset the model override, then clear optional fields without dropping hidden data', async () => {
    const { mutate } = await mountDeepSeekCard({
      mutate: vi.fn(() => Promise.resolve(remoteOk(wireNamespaces()[0]))),
    })
    fireEvent.click(screen.getByText(en.customized))
    fireEvent.click(screen.getAllByLabelText(new RegExp(en.removeModel))[0] as HTMLElement)
    fireEvent.click(screen.getByLabelText(new RegExp(en.removeModel)))
    expect(screen.getByText(en.modelsEmpty)).toBeTruthy()
    fireEvent.click(screen.getByText(en.resetModels))
    expect(screen.getByText(en.modelsInherited)).toBeTruthy()

    const names = screen.getAllByLabelText(new RegExp(en.modelName))
    expandRow(1)
    const windows = capacityInputs(en.contextWindow)
    fireEvent.change(names[0] as HTMLInputElement, { target: { value: '' } })
    fireEvent.change(windows[0] as HTMLInputElement, { target: { value: '' } })
    fireEvent.click(screen.getByText(en.apply))

    await waitFor(() => { expect(mutate).toHaveBeenCalledTimes(1) })
    expect(mutate.mock.calls[0]).toEqual([
      'llm-deepseek',
      [{
        op: 'set',
        path: ['models'],
        value: [
          { id: 'deepseek-v4-flash', description: 'Preserved hidden detail' },
          DEFAULT_DEEPSEEK_MODELS[1],
        ],
      }],
      0,
    ])
  })

  it('clears an inherited override with an unset op, never a whole-section replace', async () => {
    // A whole-section replace would clobber sibling overrides to clear one field.
    const { mutate } = await mountDeepSeekCard()
    fireEvent.click(screen.getByText(en.customized))
    const url = screen.getByLabelText<HTMLInputElement>(en.baseUrl)
    expect(url.value).toBe('https://base')
    fireEvent.change(url, { target: { value: '' } })
    fireEvent.click(screen.getByText(en.apply))
    await waitFor(() => { expect(mutate).toHaveBeenCalledTimes(1) })
    // This editor clears one field through an unset op so it cannot clobber
    // sibling overrides with a whole-section replacement.
    expect(mutate.mock.calls[0]).toEqual([
      'llm-deepseek',
      [{ op: 'unset', path: ['baseURL'] }],
      0,
    ])
  })

  it('pins the deepseek placeholder and clears typed input back to inherited', async () => {
    const { face } = scriptedFace()
    const bare: SettingsNamespaceView = {
      ns: 'llm-deepseek',
      schema: JSON.parse(JSON.stringify(DeepSeekConfig.toJSON())) as JsonValue,
      value: {},
      autoGenerate: true, applies: 'live',
      secrets: [],
      revision: 0,
    }
    const { ProviderEditor } = await import('../src/client/ProviderEditor.tsx')
    render(<ProviderEditor
      provider="deepseek-official"
      displayName="DeepSeek"
      namespace={bare}
      schema={settingsSchema}
      settingsPath={[]}
      operations={operationsWith(face)}
      t={t}
      readOnly={false}
      onClose={() => {}}
    />)
    fireEvent.click(screen.getByText(en.customized))
    const baseURL = screen.getByLabelText<HTMLInputElement>(en.baseUrl)
    expect(baseURL.placeholder).toBe('https://api.deepseek.com/anthropic')
    fireEvent.change(baseURL, { target: { value: 'https://x' } })
    expect(baseURL.value).toBe('https://x')
    fireEvent.change(baseURL, { target: { value: '' } })
    expect(baseURL.value).toBe('')
  })

  it('saves credentials without changing the default model', async () => {
    const { ctx, set } = await mountDeepSeekCard()
    const initialize = vi.spyOn(ctx.remote.session, 'initializeDefaultModel')
    fireEvent.change(await screen.findByLabelText(en.keyInput), { target: { value: 'test-key' } })
    fireEvent.click(screen.getByText(en.apply))
    await waitFor(() => { expect(screen.queryByText(en.apply)).toBeNull() })
    expect(set).toHaveBeenCalledOnce()
    expect(initialize).not.toHaveBeenCalled()
  })

  it('rejects an invalid draft before writing', async () => {
    const { mutate } = await mountDeepSeekCard()
    fireEvent.click(screen.getByText(en.customized))
    fireEvent.change(screen.getByLabelText(en.baseUrl), { target: { value: 'not-a-url' } })
    fireEvent.click(screen.getByText(en.apply))
    await screen.findByText(/baseURL/)
    expect(mutate).not.toHaveBeenCalled()
  })

  it('edits a pi-ai profile with the curated fields only', async () => {
    const { mutate } = await mountSection()
    fireEvent.click(screen.getByRole('button', { name: openaiCopy(en.editProvider) }))
    // The configured credential shows as the stored placeholder.
    const editorKey = await screen.findByLabelText<HTMLInputElement>(en.keyInput)
    await waitFor(() => { expect(editorKey.placeholder).toBe(en.keyStored) })
    // pi-ai carries Base URL too: the stored override shows as the value and
    // the effective profile endpoint as its placeholder source.
    fireEvent.click(screen.getByText(en.customized))
    const url = screen.getByLabelText<HTMLInputElement>(en.baseUrl)
    expect(url.value).toBe('https://proxy')
    fireEvent.change(url, { target: { value: 'https://proxy/v2' } })
    fireEvent.click(screen.getByText(en.apply))
    await waitFor(() => { expect(mutate).toHaveBeenCalledTimes(1) })
    // Only the edited field travels: apiKeyEnv and headers were already stored
    // with these values, so no op restates them.
    expect(mutate.mock.calls[0]).toEqual([
      'llm-pi-ai',
      [{ op: 'set', path: ['providers', 'openai', 'baseURL'], value: 'https://proxy/v2' }],
      0,
    ])
  })

  it('adds a dormant provider with a derived reference and stores its key', async () => {
    const { mutate, set } = await mountSection()
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    const grid = screen.getByRole('list', { name: en.addTitle })
    expect(within(grid).getAllByRole('button').map(tile => tile.lastElementChild?.textContent))
      .toEqual(['anthropic', 'broken', 'plain', en.addOther])
    fireEvent.click(within(grid).getByRole('button', { name: 'anthropic' }))
    // A dormant profile has no endpoint anywhere: the pi-ai placeholder
    // falls back to the provider-default wording.
    fireEvent.click(screen.getByText(en.customized))
    expect(screen.getByLabelText<HTMLInputElement>(en.baseUrl).placeholder).toBe(en.baseUrlDefault)
    const addKey = screen.getByLabelText<HTMLInputElement>(en.keyInput)
    expect(addKey.placeholder).toBe(en.keyPlaceholderNative)
    fireEvent.change(addKey, { target: { value: 'sk-ant' } })
    fireEvent.click(screen.getByText(en.connect))
    await waitFor(() => { expect(mutate).toHaveBeenCalledTimes(1) })
    expect(mutate.mock.calls[0]).toEqual([
      'llm-pi-ai',
      [{ op: 'set', path: ['providers', 'anthropic', 'apiKeyEnv'], value: 'ANTHROPIC_API_KEY' }],
      0,
    ])
    await waitFor(() => { expect(set).toHaveBeenCalledWith('ANTHROPIC_API_KEY', 'sk-ant') })
  })

  it('keeps pi-ai provider-native authentication when no key is entered', async () => {
    const { mutate, set } = await mountSection()
    openKnown('anthropic')
    fireEvent.click(screen.getByText(en.connect))
    await waitFor(() => { expect(mutate).toHaveBeenCalledOnce() })
    expect(mutate.mock.calls[0]).toEqual([
      'llm-pi-ai',
      [{ op: 'set', path: ['providers', 'anthropic'], value: {} }],
      0,
    ])
    expect(set).not.toHaveBeenCalled()
  })

  it('retries only the credential after refreshed settings already committed', async () => {
    const committed = wireNamespaces()[2]!
    const afterSettings: SettingsNamespaceView = {
      ...committed,
      value: { providers: {
        ...(committed.value as { providers: object }).providers,
        anthropic: { apiKeyEnv: 'ANTHROPIC_API_KEY' },
      } },
      user: { providers: {
        ...(committed.user as { providers: object }).providers,
        anthropic: { apiKeyEnv: 'ANTHROPIC_API_KEY' },
      } },
      revision: 1,
    }
    const mutate = vi.fn(() => Promise.resolve(remoteOk(afterSettings)))
    const set = vi.fn()
      .mockResolvedValueOnce(remoteFail('credential store unavailable'))
      .mockResolvedValueOnce(remoteOk(undefined))
    const { face, controller, mirror } = await mountSection({ mutate, set })
    openKnown('anthropic')
    fireEvent.change(screen.getByLabelText<HTMLInputElement>(en.keyInput), { target: { value: 'sk-ant' } })
    fireEvent.click(screen.getByText(en.connect))
    await screen.findByText('credential store unavailable')
    expect(mutate).toHaveBeenCalledOnce()
    face.settings.describe.mockResolvedValue(remoteOk({
      writable: true,
      hasDocument: false,
      namespaces: wireNamespaces().map(namespace => namespace.ns === 'llm-pi-ai' ? afterSettings : namespace),
    }))
    // The refreshed settings answer reaches the page through the mirror's own
    // refresh (the document commit's invalidation in production).
    await act(async () => {
      await mirror.load()
      await controller.load()
    })
    expect(controller.store.getSnapshot().namespaces.get('llm-pi-ai')?.revision).toBe(1)
    fireEvent.click(screen.getByText(en.connect))
    await waitFor(() => { expect(set).toHaveBeenCalledTimes(2) })
    expect(mutate).toHaveBeenCalledOnce()
    expect(set).toHaveBeenLastCalledWith('ANTHROPIC_API_KEY', 'sk-ant')
  })

  it('switches the add card target and degrades unknown or broken targets loudly', async () => {
    await mountSection()
    openKnown('broken')
    await screen.findByText(/unresolvable settings path/)
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    fireEvent.click(within(screen.getByRole('list', { name: en.addTitle })).getByRole('button', { name: 'plain' }))
    await waitFor(() => {
      expect(screen.getAllByText(content => content.includes(en.advancedHint)).length).toBeGreaterThan(0)
    })
    // The hint-only card cannot apply anything, and offers no key field.
    expect(screen.getByText<HTMLButtonElement>(en.connect).disabled).toBe(true)
    expect(screen.queryAllByLabelText(en.keyInput)).toHaveLength(0)
  })

  it('surfaces a rejected settings write and never stores the key after it', async () => {
    const { set } = await mountSection({
      mutate: vi.fn(() => Promise.resolve(remoteFail('llm-pi-ai: unknown pi-ai provider "bogus"', 'settings/rejected'))),
    })
    openKnown('anthropic')
    fireEvent.change(screen.getByLabelText<HTMLInputElement>(en.keyInput), { target: { value: 'sk-x' } })
    fireEvent.click(screen.getByText(en.connect))
    await screen.findByText(/unknown pi-ai provider/)
    expect(set).not.toHaveBeenCalled()
  })

  it('renders the card without the stored-key hint when the credential probe is refused', async () => {
    const { face } = scriptedFace()
    face.credentials.describe = vi.fn(() => Promise.resolve(remoteFail('no credential provider')))
    const controller = new ModelsSettingsStore(ctxWith(face), settingsSchema, new SettingsDescribeMirror(ctxWith(face)))
    await controller.load()
    render(<ModelsSection
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
      {...pageHooks()}
      operations={operationsWith(face)}
      schema={settingsSchema}
      t={t}
      renderSlot={() => null}
    />)
    const key = await screen.findByLabelText<HTMLInputElement>(en.keyInput)
    expect(key.placeholder).toBe(en.keyPlaceholder)
  })

  it('tells the user to reopen when another writer moved the namespace first', async () => {
    // The stale-draft overwrite: two tabs open the same card, the other saves,
    // and this one must be refused rather than replay its opening snapshot.
    const { set } = await mountDeepSeekCard({
      mutate: vi.fn(() => Promise.resolve(remoteFail('changed since it was read', 'settings/conflict'))),
    })
    fireEvent.click(screen.getByText(en.customized))
    fireEvent.change(screen.getByLabelText<HTMLInputElement>(en.baseUrl), { target: { value: 'https://mine' } })
    fireEvent.click(screen.getByText(en.apply))
    await screen.findByText(en.conflict)
    expect(set).not.toHaveBeenCalled()
  })

  it('keeps the card usable after a refused write', async () => {
    await mountDeepSeekCard({
      mutate: vi.fn(() => Promise.resolve(remoteFail('the host refused', 'settings/rejected'))),
    })
    fireEvent.click(screen.getByText(en.customized))
    fireEvent.change(screen.getByLabelText<HTMLInputElement>(en.baseUrl), { target: { value: 'https://next' } })
    fireEvent.click(screen.getByText(en.apply))
    await screen.findByText('the host refused')
    // Not stuck in `applying…`: the finally cleared busy, so Apply is live again.
    expect(screen.getByText(en.apply)).toBeTruthy()
  })

  it('surfaces a shadowed credential write on the card', async () => {
    await mountFirstRun({
      set: vi.fn(() => Promise.resolve(remoteFail('credentials: DEEPSEEK_API_KEY is shadowed by the read-only environment'))),
    })
    const key = screen.getByLabelText<HTMLInputElement>(en.keyInput)
    fireEvent.change(key, { target: { value: 'sk-live' } })
    fireEvent.click(screen.getByText(en.apply))
    await screen.findByText(/shadowed by the read-only environment/)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('locks the key input when the launch environment provides the credential', async () => {
    const { face } = await mountSection()
    face.credentials.describe.mockImplementation((refs: string[]) => Promise.resolve(remoteOk(
      Object.fromEntries(refs.map(ref => [ref, {
        configured: ref === 'OPENAI_API_KEY', source: 'env', writable: false,
      }])),
    )))
    fireEvent.click(screen.getByRole('button', { name: openaiCopy(en.editProvider) }))
    const editorKey = await screen.findByLabelText<HTMLInputElement>(en.keyInput)
    await waitFor(() => { expect(editorKey.placeholder).toBe(en.keyEnvLocked) })
    expect(editorKey.disabled).toBe(true)
  })

  it('keeps a failed credential describe silent and the input usable', async () => {
    const { face, set } = await mountSection()
    face.credentials.describe.mockImplementation(() => Promise.resolve(remoteFail('down', 'gateway/internal')))
    fireEvent.click(screen.getByRole('button', { name: openaiCopy(en.editProvider) }))
    const editorKey = await screen.findByLabelText<HTMLInputElement>(en.keyInput)
    expect(editorKey.placeholder).toBe(en.keyPlaceholderNative)
    fireEvent.change(editorKey, { target: { value: 'sk-live' } })
    fireEvent.click(screen.getByText(en.apply))
    await waitFor(() => { expect(set).toHaveBeenCalledTimes(1) })
  })

  it('requires confirmation before removing a user-added provider', async () => {
    const { mutate, unset, view } = await mountSection()
    let dialog = askRemove(OPENAI_TARGET)
    expect(dialog.textContent).toContain(openaiCopy(en.deleteDescriptionWithCredential))
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: en.cancel }))
    fireEvent.click(within(dialog).getByRole('button', { name: en.cancel }))
    expect(screen.queryByRole('dialog', { name: openaiCopy(en.deleteTitle) })).toBeNull()

    dialog = askRemove(OPENAI_TARGET)
    fireEvent.click(within(dialog).getByRole('button', { name: en.close }))
    expect(screen.queryByRole('dialog', { name: openaiCopy(en.deleteTitle) })).toBeNull()
    expect(mutate).not.toHaveBeenCalled()
    expect(unset).not.toHaveBeenCalled()

    removeThroughMenu(OPENAI_TARGET)
    expect(screen.queryByRole('dialog', { name: openaiCopy(en.deleteTitle) })).toBeNull()
    expect(document.querySelector('[data-settings-row="provider:openai"]')).toBeNull()
    expect(unset).not.toHaveBeenCalled()
    view.unmount()
    await waitFor(() => { expect(mutate).toHaveBeenCalledTimes(1) })
    expect(unset).toHaveBeenCalledWith('OPENAI_API_KEY')
    expect(unset.mock.invocationCallOrder[0]).toBeLessThan(mutate.mock.invocationCallOrder[0] as number)
    expect(mutate.mock.calls[0]).toEqual([
      'llm-pi-ai',
      [{ op: 'unset', path: ['providers', 'openai'] }],
      undefined,
    ])
  })

  it('renders the load failure with a retry control', async () => {
    const face = scriptedFace()
    face.face.llm.listProviders.mockResolvedValue(remoteFail('directory down', 'gateway/internal'))
    const controller = new ModelsSettingsStore(
      ctxWith(face.face), settingsSchema, new SettingsDescribeMirror(ctxWith(face.face)))
    await controller.load()
    render(<ModelsSection
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
      {...pageHooks()}
      operations={operationsWith(face.face)}
      schema={settingsSchema}
      t={t}
      renderSlot={() => null}
    />)
    expect(screen.getByText(/directory down/)).toBeTruthy()
    fireEvent.click(screen.getByText(en.retry))
    await waitFor(() => { expect(screen.queryByText(/directory down/)).toBeNull() })
  })

  it('shows the read-only notice and disables mutations for a read-only provider', async () => {
    const { face } = await mountSection()
    face.settings.describe.mockImplementation(() => Promise.resolve(remoteOk({
      writable: false,
      hasDocument: false,
      namespaces: wireNamespaces(),
    })))
    const controller = new ModelsSettingsStore(ctxWith(face), settingsSchema, new SettingsDescribeMirror(ctxWith(face)))
    await controller.load()
    cleanup()
    render(<ModelsSection
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
      {...pageHooks()}
      operations={operationsWith(face)}
      schema={settingsSchema}
      t={t}
      renderSlot={() => null}
    />)
    expect(screen.getByText(en.readOnly)).toBeTruthy()
    expect(menuOf(OPENAI_TARGET).disabled).toBe(true)
    expect(screen.getByText<HTMLButtonElement>(en.add).disabled).toBe(true)
  })

  it('toggles the row editor closed on a second edit click and on cancel', async () => {
    const { mutate } = await mountSection()
    const edit = screen.getByRole('button', { name: openaiCopy(en.editProvider) })
    fireEvent.click(edit)
    await waitFor(() => { expect(screen.queryAllByLabelText(en.keyInput).length).toBe(1) })
    fireEvent.click(edit)
    expect(screen.queryAllByLabelText(en.keyInput)).toHaveLength(0)
    fireEvent.click(edit)
    await waitFor(() => { expect(screen.queryAllByLabelText(en.keyInput).length).toBe(1) })
    fireEvent.click(screen.getByText(en.cancel))
    expect(screen.queryAllByLabelText(en.keyInput)).toHaveLength(0)
    expect(mutate).not.toHaveBeenCalled()
  })

  it('opens the add card on the provider grid with Other offered', async () => {
    await mountSection()
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    expect(screen.getByText(en.addPickDescription)).toBeTruthy()
    const grid = screen.getByRole('list', { name: en.addTitle })
    expect(within(grid).getAllByRole('button').map(tile => tile.lastElementChild?.textContent)).toEqual(['anthropic', 'broken', 'plain', en.addOther])
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.add }).disabled).toBe(true)
  })

  it('offers Other alone when every known provider is already configured', async () => {
    const scripted = scriptedFace()
    scripted.face.llm.listConfigurableProviders.mockResolvedValue(remoteOk([
      { provider: 'deepseek-official', displayName: 'DeepSeek', settingsNs: 'llm-deepseek', settingsPath: [] },
      { provider: 'openai', displayName: 'openai', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'openai'] },
    ]))
    await mountFace(scripted)
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    expect(within(screen.getByRole('list', { name: en.addTitle })).getAllByRole('button').map(tile => tile.lastElementChild?.textContent))
      .toEqual([en.addOther])
  })

  it('hides the add action when neither a known provider nor Other can be added', async () => {
    const scripted = scriptedFace()
    scripted.face.llm.listConfigurableProviders.mockResolvedValue(remoteOk([
      { provider: 'openai', displayName: 'openai', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'openai'] },
    ]))
    // A pi-ai schema naming no protocol leaves nothing to declare either.
    const protocolless = JSON.parse(JSON.stringify(
      Schema.object({ providers: Schema.dict(Schema.object({})) }).toJSON(),
    )) as JsonValue
    scripted.face.settings.describe.mockResolvedValue(remoteOk({
      writable: true, hasDocument: false,
      namespaces: wireNamespaces().map(view => view.ns === 'llm-pi-ai' ? { ...view, schema: protocolless } : view),
    }))
    await mountFace(scripted)
    expect(screen.queryByRole('button', { name: en.add })).toBeNull()
  })

  it('drops Other when the pi-ai namespace disappears mid-card', async () => {
    const { face, controller, mirror } = await mountSection()
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    fireEvent.click(screen.getByRole('button', { name: en.addOther }))
    expect(screen.getByRole('textbox', { name: en.customRoute })).toBeTruthy()
    face.settings.describe.mockResolvedValue(remoteOk({
      writable: true, hasDocument: false,
      namespaces: wireNamespaces().filter(view => view.ns !== 'llm-pi-ai'),
    }))
    // A namespace change reaches the page through the mirror's own refresh.
    await act(async () => {
      await mirror.load()
      await controller.load()
    })
    // Nothing can be declared any more, so the form is gone rather than left
    // to create a route the Host would refuse; the grid stands alone.
    expect(screen.queryByRole('textbox', { name: en.customRoute })).toBeNull()
    expect(screen.queryByRole('button', { name: en.addOther })).toBeNull()
    expect(screen.getByRole('list', { name: en.addTitle })).toBeTruthy()
  })

  it('returns from a picked provider to the grid with Back', async () => {
    await mountSection()
    openKnown('anthropic')
    expect(screen.getByText(en.addKnownDescription)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    expect(screen.getByRole('list', { name: en.addTitle })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.addOther }))
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    expect(screen.getByRole('list', { name: en.addTitle })).toBeTruthy()
  })

  it('collapses the add card from Other on cancel', async () => {
    await mountSection()
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    fireEvent.click(screen.getByRole('button', { name: en.addOther }))
    fireEvent.click(screen.getByText(en.cancel))
    expect(screen.queryByRole('textbox', { name: en.customRoute })).toBeNull()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.add }).disabled).toBe(false)
  })

  it('cancels the add card back to the add button', async () => {
    await mountSection()
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    fireEvent.click(screen.getByText(en.cancel))
    expect(screen.queryByRole('list', { name: en.addTitle })).toBeNull()
    openKnown('anthropic')
    fireEvent.click(screen.getByText(en.cancel))
    expect(screen.queryByRole('list', { name: en.addTitle })).toBeNull()
    expect(screen.queryAllByLabelText(en.keyInput)).toHaveLength(0)
  })

  it('collapses the setup card on cancel without disturbing another open card', async () => {
    // The regression: the setup card shared the row/add/declare close handler,
    // so cancelling it discarded the add card's draft while staying open itself.
    await mountFirstRun()
    expect(screen.getAllByLabelText(en.keyInput)).toHaveLength(1)
    openKnown('anthropic')
    expect(screen.getAllByLabelText(en.keyInput)).toHaveLength(2)

    // The setup card is the first one on the page, below the add card.
    const setup = document.querySelector<HTMLElement>('[data-settings-row="provider:deepseek-official"]')!
    fireEvent.click(within(setup).getByText(en.cancel))
    // The add card kept its draft…
    expect(screen.getByRole('button', { name: en.back })).toBeTruthy()
    // …and DeepSeek collapsed to an ordinary card carrying the missing-key dot.
    expect(screen.getAllByLabelText(en.keyInput)).toHaveLength(1)
    expect(screen.getAllByRole('img', { name: en.credentialMissing })
      .some(dot => dot.closest('[data-settings-row]')?.textContent?.includes('DeepSeek') === true)).toBe(true)
    // Its card reopens through Edit, which closes the add card as any row does.
    fireEvent.click(screen.getByRole('button', { name: deepSeekCopy(en.editProvider) }))
    expect(screen.getAllByLabelText(en.keyInput)).toHaveLength(1)
    expect(screen.queryByRole('button', { name: en.back })).toBeNull()
  })

  it('loads on first render of an idle controller', async () => {
    const { face } = scriptedFace()
    const controller = new ModelsSettingsStore(ctxWith(face), settingsSchema, new SettingsDescribeMirror(ctxWith(face)))
    render(<ModelsSection
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
      {...pageHooks()}
      operations={operationsWith(face)}
      schema={settingsSchema}
      t={t}
      renderSlot={() => null}
    />)
    await screen.findByText('DeepSeek')
  })

  it('removes by unsetting the profile path, never by rebuilding the section', async () => {
    // The page only needs to name the profile path; rebuilding the section
    // would widen the write for no benefit.
    const { face, mutate, controller } = await mountSection()
    await removeProviderProfile(
      operationsWith(face),
      controller,
      { settingsNs: 'llm-plain', settingsPath: ['ghost-profile'] },
    )
    expect(mutate.mock.calls[0]).toEqual([
      'llm-plain',
      [{ op: 'unset', path: ['ghost-profile'] }],
      undefined,
    ])
  })

  it('keeps the snapshot untouched and reports the message when a removal write is refused', async () => {
    const { face, controller } = await mountSection({
      mutate: vi.fn(() => Promise.resolve(remoteFail('read-only', 'settings/rejected'))),
    })
    const before = controller.store.getSnapshot().rows
    const failure = await removeProviderProfile(
      operationsWith(face),
      controller,
      { settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'openai'] },
    )
    expect(failure).toBe('read-only')
    expect(controller.store.getSnapshot().rows).toBe(before)
  })

  it('does not remove provider settings when its managed credential removal is refused', async () => {
    const { face, controller, mutate } = await mountSection({
      unset: vi.fn(() => Promise.resolve(remoteFail('credential is read-only'))),
    })
    const failure = await removeProviderProfile(
      operationsWith(face),
      controller,
      {
        settingsNs: 'llm-pi-ai',
        settingsPath: ['providers', 'openai'],
        credentialRef: 'OPENAI_API_KEY',
      },
    )
    expect(failure).toBe('credential is read-only')
    expect(mutate).not.toHaveBeenCalled()
  })

})

describe('apiKeyFailure', () => {
  it('treats a blank field as no failure — it means keep the stored key', () => {
    expect(apiKeyFailure('')).toBeUndefined()
  })

  it.each([
    ['a printable-ASCII key', 'sk-0123456789'],
    ['a padded key, which the caller trims', '  sk-abc  '],
    ['the printable-ASCII boundary characters', '!~'],
    ['a hyphenated key carrying an equals sign', 'sk-ABC=xyz'],
    ['an all-upper-case key ending in base64 padding', 'ABCD=='],
    ['an all-upper-case key ending in one padding character', 'MNOPQRST='],
  ])('accepts %s', (_label, draft) => {
    expect(apiKeyFailure(draft)).toBeUndefined()
  })

  it.each([
    ['spaces', '   '],
    ['a tab', '\t'],
  ])('fails a field holding only %s instead of silently dropping it', (_label, draft) => {
    expect(apiKeyFailure(draft)).toBe('keyBlank')
  })

  it.each([
    ['an emoji', 'sk-\u{1F600}'],
    ['CJK text', 'sk-你好'],
    ['full-width punctuation', 'sk-abc，'],
    ['an interior space', 'sk-abc def'],
    ['a C0 control character', 'sk-abc\x01'],
    ['a latin-1 character', 'sk-café'],
  ])('fails %s as illegal characters', (_label, draft) => {
    expect(apiKeyFailure(draft)).toBe('keyIllegalCharacters')
  })

  it.each([
    ['a pasted environment line', 'DEEPSEEK_API_KEY=sk-abc'],
    ['double quotes', '"sk-abc"'],
    ['single quotes', '\'sk-abc\''],
    ['backticks', '`sk-abc`'],
  ])('fails %s as a format failure', (_label, draft) => {
    expect(apiKeyFailure(draft)).toBe('keyIllegalCharacters')
  })

  it('needs a matching closing quote before it calls a value wrapped', () => {
    // A lone quote and an unbalanced one are legal printable ASCII, so the
    // heuristic leaves them alone rather than guessing at a paste error.
    expect(apiKeyFailure('"')).toBeUndefined()
    expect(apiKeyFailure('"a')).toBeUndefined()
  })
})

it.each([en, zh])('edits the account model catalog without credential or endpoint fields', async (copy) => {
  const mutate = vi.fn(() => Promise.resolve(remoteOk(accountNamespace())))
  const scripted = scriptedFace({ mutate })
  const ops = operationsWith(scripted.face)
  const describe = vi.spyOn(ops, 'describeCredential')
  const namespace = accountNamespace()
  const onClose = vi.fn()
  render(<ProviderEditor provider="deepseek-account" displayName={copy.deepSeekAccount}
    namespace={namespace} settingsPath={[]} schema={settingsSchema}
    operations={ops} t={key => copy[key]} readOnly={false} onClose={onClose} />)
  expect(screen.queryByLabelText(copy.keyInput)).toBeNull()
  expect(screen.queryByLabelText(copy.baseUrl)).toBeNull()
  expect(describe).not.toHaveBeenCalled()
  expect(screen.getByDisplayValue('deepseek-v4-flash')).toBeTruthy()
  expect(screen.queryByText(content => content.includes(copy.advancedHint))).toBeNull()
  await expect(`${document.body.textContent}\n`)
    .toMatchFileSnapshot(`./expected/deepseek-account-${copy === en ? 'en' : 'zh'}.txt`)
  const set = vi.spyOn(ops, 'storeCredential')
  fireEvent.change(screen.getAllByLabelText(new RegExp(copy.modelId))[0]!, { target: { value: 'deepseek-v4-mini' } })
  fireEvent.click(screen.getByText(copy.apply))
  await waitFor(() => { expect(onClose).toHaveBeenCalledWith(true) })
  expect(mutate.mock.calls[0]).toEqual([
    'llm-deepseek-account',
    [{
      op: 'set',
      path: ['models'],
      value: [
        {
          id: 'deepseek-v4-mini',
          name: 'DeepSeek-V4-Flash',
          description: 'Preserved hidden detail',
          contextWindow: 1_000_000,
        },
        { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro', contextWindow: 1_000_000 },
      ],
    }],
    0,
  ])
  expect(set).not.toHaveBeenCalled()
})

it('keeps the DeepSeek editor for an account route under a renamed settings entry', async () => {
  const namespace = accountNamespace('team-account-entry')
  const mutate = vi.fn(() => Promise.resolve(remoteOk(namespace)))
  const ops = operationsWith(scriptedFace({ mutate }).face)
  const set = vi.spyOn(ops, 'storeCredential')
  const onClose = vi.fn()
  render(<ProviderEditor provider="deepseek-account" displayName={en.deepSeekAccount}
    namespace={namespace} settingsPath={[]} schema={settingsSchema}
    operations={ops} t={t} readOnly={false} onClose={onClose} />)
  expect(screen.queryByText(content => content.includes(en.advancedHint))).toBeNull()
  expect(screen.getByDisplayValue('deepseek-v4-flash')).toBeTruthy()
  fireEvent.change(screen.getAllByLabelText(new RegExp(en.modelId))[0]!, { target: { value: 'deepseek-v4-mini' } })
  fireEvent.click(screen.getByText(en.apply))
  await waitFor(() => { expect(onClose).toHaveBeenCalledWith(true) })
  expect(mutate).toHaveBeenCalledWith('team-account-entry', expect.any(Array), 0)
  expect(set).not.toHaveBeenCalled()
})

it('opens the account row from the section and saves to its own namespace', async () => {
  const namespace = accountNamespace()
  const mutate = vi.fn(() => Promise.resolve(remoteOk(namespace)))
  const { controller, set } = await mountSection({ mutate })
  const row = controller.store.getSnapshot().rows[0]!
  await act(async () => { controller.store.update((state) => {
    state.rows = [{
      ...row,
      accountAvailable: true,
      entry: {
        provider: 'deepseek-account', displayName: en.deepSeekAccount, settingsNs: namespace.ns, settingsPath: [], active: true,
      },
    }, ...state.rows]
  }) })
  fireEvent.click(screen.getByRole('button', {
    name: providerCopy(en.editProvider, { provider: 'deepseek-account', displayName: en.deepSeekAccount }),
  }))
  expect(screen.getByDisplayValue('deepseek-v4-flash')).toBeTruthy()
  fireEvent.change(screen.getAllByLabelText(new RegExp(en.modelId))[0]!, { target: { value: 'deepseek-v4-mini' } })
  fireEvent.click(screen.getByText(en.apply))
  await waitFor(() => { expect(mutate).toHaveBeenCalledTimes(1) })
  expect(mutate.mock.calls[0]).toEqual([
    'llm-deepseek-account',
    [{
      op: 'set',
      path: ['models'],
      value: [
        {
          id: 'deepseek-v4-mini',
          name: 'DeepSeek-V4-Flash',
          description: 'Preserved hidden detail',
          contextWindow: 1_000_000,
        },
        { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro', contextWindow: 1_000_000 },
      ],
    }],
    0,
  ])
  expect(set).not.toHaveBeenCalled()
})

it('renders the localized account row and supports catalogs without capacity defaults', async () => {
  const scripted = scriptedFace({})
  const { controller, view } = await mountFace(scripted)
  const row = controller.store.getSnapshot().rows[0]!
  await act(async () => { controller.store.update((state) => {
    state.rows = [{ ...row, accountAvailable: true, entry: { ...row.entry, provider: 'deepseek-account' } }]
  }) })
  expect(screen.getByText(en.deepSeekAccount)).toBeTruthy()
  view.unmount()
  const namespace = accountNamespace()
  render(<ProviderEditor provider="deepseek-account" displayName={en.deepSeekAccount}
    namespace={{ ...namespace, value: { models: [] }, base: { models: [] } }} settingsPath={[]} schema={settingsSchema}
    operations={operationsWith(scripted.face)} t={t} readOnly={false} onClose={() => {}} />)
  expect(screen.queryByLabelText(en.keyInput)).toBeNull()
})

describe('Models page layout (spec client/0004 AC-12, AC-3, AC-24)', () => {
  /** The face with an endpoint for openai, so its card can name the host. */
  function faceWithEndpoint() {
    const scripted = scriptedFace()
    const directory = [
      { provider: 'deepseek-official', displayName: 'DeepSeek', settingsNs: 'llm-deepseek', settingsPath: [] },
      {
        provider: 'openai', displayName: 'OpenAI', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'openai'],
        baseURL: 'https://proxy.example/v1', api: 'openai-responses',
      },
      { provider: 'anthropic', displayName: 'anthropic', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'anthropic'] },
    ]
    scripted.face.llm.listConfigurableProviders.mockResolvedValue(remoteOk(directory))
    scripted.face.llm.listProviders.mockResolvedValue(remoteOk([
      { id: 'deepseek-official', name: 'DeepSeek' },
      { id: 'openai', name: 'OpenAI' },
    ]))
    return scripted
  }

  const OPENAI = { provider: 'openai', displayName: 'OpenAI' }

  /** A catalog listing these groups. */
  function catalogOf(groups: ModelCatalog['groups']): ModelCatalog {
    return {
      default: { provider: groups[0]!.id, model: groups[0]!.models[0]!.id },
      routableProviders: groups.map(group => group.id),
      groups,
      failures: [],
    }
  }

  it('AC-12 orders Combos, Providers, then the fallback footer, under a header with Check all and Add provider', async () => {
    const scripted = faceWithEndpoint()
    const { face } = scripted
    const controller = new ModelsSettingsStore(ctxWith(face), settingsSchema, new SettingsDescribeMirror(ctxWith(face)))
    await controller.load()
    render(<ModelsSection
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
      {...pageHooks()}
      operations={operationsWith(face)}
      schema={settingsSchema}
      t={t}
      renderSlot={(name: string) => <div data-testid={name} />}
    />)
    const top = screen.getByTestId('settings.models.top')
    const providers = screen.getByRole('heading', { name: en.providersTitle })
    const footer = screen.getByTestId('settings.models.footer')
    expect(top.compareDocumentPosition(providers) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(providers.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('button', { name: en.checkAll })).toBeTruthy()
    expect(screen.getByRole('button', { name: en.add })).toBeTruthy()
  })

  it('AC-12 shows each card\'s glyph, name, endpoint host, model count, badge, and actions', async () => {
    await mountFace(faceWithEndpoint(), catalogOf([{ id: 'openai', name: 'OpenAI', models: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] }]))
    const card = document.querySelector<HTMLElement>('[data-settings-row="provider:openai"]')!
    expect(card.querySelector('[data-provider-glyph]')).not.toBeNull()
    expect(within(card).getByText('OpenAI')).toBeTruthy()
    expect(within(card).getByText(`proxy.example · ${en.modelCount.replace('{count}', '2')}`)).toBeTruthy()
    expect(within(card).getByRole('img', { name: en.credentialConfigured })).toBeTruthy()
    expect(within(card).getByRole('button', { name: providerCopy(en.testProvider, OPENAI) })).toBeTruthy()
    expect(within(card).getByRole('button', { name: providerCopy(en.editProvider, OPENAI) })).toBeTruthy()
    fireEvent.click(menuOf(OPENAI))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([en.duplicate, en.remove])
  })

  it('AC-12 counts one model in the singular and names no host without an endpoint', async () => {
    await mountFace(faceWithEndpoint(), catalogOf([{ id: 'deepseek-official', name: 'DeepSeek', models: [{ id: 'a', name: 'A' }] }]))
    const card = document.querySelector<HTMLElement>('[data-settings-row="provider:deepseek-official"]')!
    expect(within(card).getByText(en.modelCountOne)).toBeTruthy()
  })

  it('AC-24 sends no health or icon request when the page opens', async () => {
    const { face } = await mountFace(faceWithEndpoint())
    expect(face.providerHealth.check).not.toHaveBeenCalled()
    expect(face.providerHealth.checkAll).not.toHaveBeenCalled()
    expect(face.providerHealth.siteIcon).not.toHaveBeenCalled()
  })

  it('AC-12 Test checks one provider and its dot shows the result', async () => {
    const { face } = await mountFace(faceWithEndpoint())
    fireEvent.click(screen.getByRole('button', { name: providerCopy(en.testProvider, OPENAI) }))
    expect(face.providerHealth.check).toHaveBeenCalledExactlyOnceWith({ provider: 'openai' })
    expect(await screen.findByRole('img', { name: en.healthOk.replace('{latency}', '42') })).toBeTruthy()
  })

  it('AC-12 and AC-3 Check all checks every live route, and a rejected key raises the attention source', async () => {
    const { face, health } = await mountFace(faceWithEndpoint())
    face.providerHealth.checkAll.mockResolvedValueOnce(remoteOk([
      { provider: 'openai', checkedAt: 0, result: { kind: 'auth', status: 401 } },
      { provider: 'deepseek-official', checkedAt: 0, result: { kind: 'rate-limited' } },
    ]))
    fireEvent.click(screen.getByRole('button', { name: en.checkAll }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.checkingAll }).disabled).toBe(true)
    expect(await screen.findByRole('img', { name: en.healthAuth })).toBeTruthy()
    expect(screen.getByRole('img', { name: en.healthRateLimited })).toBeTruthy()
    expect(face.providerHealth.checkAll).toHaveBeenCalledOnce()
    expect(health.attention.getSnapshot()).toBe(true)
  })

  it('AC-12 names every health result in the card dot', async () => {
    const { face } = await mountFace(faceWithEndpoint())
    const results = [
      [{ kind: 'ok', latencyMs: 10, keyVerified: false }, en.healthOkUnverified],
      [{ kind: 'auth' }, en.healthAuthMissing],
      [{ kind: 'unreachable', timedOut: true }, en.healthTimedOut],
      [{ kind: 'unreachable', timedOut: false }, en.healthUnreachable],
      [{ kind: 'unverifiable' }, en.healthUnverifiable],
      [{ kind: 'error', status: 503 }, en.healthError.replace('{status}', '503')],
    ] as const
    for (const [result, label] of results) {
      face.providerHealth.check.mockResolvedValueOnce(remoteOk({ provider: 'openai', checkedAt: 0, result }))
      fireEvent.click(screen.getByRole('button', { name: providerCopy(en.testProvider, OPENAI) }))
      expect(await screen.findByRole('img', { name: label })).toBeTruthy()
    }
    face.providerHealth.check.mockResolvedValueOnce(remoteFail('down', 'gateway/internal'))
    fireEvent.click(screen.getByRole('button', { name: providerCopy(en.testProvider, OPENAI) }))
    expect(await screen.findByRole('img', { name: en.healthFailed })).toBeTruthy()
  })

  it('AC-4 lists each configured provider as a search row', async () => {
    const { controller } = await mountFace(faceWithEndpoint())
    expect(providerSearchRows(controller, ['key'])).toEqual([
      { anchor: 'provider:deepseek-official', label: 'DeepSeek', keywords: ['deepseek-official', 'key'] },
      { anchor: 'provider:openai', label: 'OpenAI', keywords: ['openai', 'key'] },
    ])
  })

  it('AC-9 reports the page unsaved while any of its forms is, and saved only once all are', async () => {
    const { face } = faceWithEndpoint()
    const controller = new ModelsSettingsStore(ctxWith(face), settingsSchema, new SettingsDescribeMirror(ctxWith(face)))
    await controller.load()
    const reporters: Record<string, (unsaved: boolean) => void> = {}
    const setUnsaved = vi.fn()
    const view = render(<ModelsSection
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
      {...pageHooks()}
      operations={operationsWith(face)}
      schema={settingsSchema}
      t={t}
      setUnsaved={setUnsaved}
      renderSlot={(name: string, owner: { setUnsaved?: (unsaved: boolean) => void }) => {
        if (owner.setUnsaved !== undefined) reporters[name] = owner.setUnsaved
        return null
      }}
    />)
    act(() => { reporters['settings.models.top']!(true) })
    act(() => { reporters['settings.models.footer']!(true) })
    expect(setUnsaved.mock.calls).toEqual([[true]])
    act(() => { reporters['settings.models.top']!(false) })
    expect(setUnsaved.mock.calls).toEqual([[true]])
    act(() => { reporters['settings.models.footer']!(false) })
    expect(setUnsaved.mock.calls).toEqual([[true], [false]])
    act(() => { reporters['settings.models.footer']!(true) })
    view.unmount()
    expect(setUnsaved).toHaveBeenLastCalledWith(false)
  })

  it('AC-10 closes the open editor of the provider being removed', async () => {
    await mountFace(faceWithEndpoint())
    fireEvent.click(screen.getByRole('button', { name: providerCopy(en.editProvider, OPENAI) }))
    expect(await screen.findByLabelText(en.keyInput)).toBeTruthy()
    removeThroughMenu(OPENAI)
    expect(screen.queryByLabelText(en.keyInput)).toBeNull()
  })

  it('AC-12 shows a stored site icon and duplicates an endpoint without a route protocol', async () => {
    const scripted = faceWithEndpoint()
    const icon = 'data:image/png;base64,iVBORw0KGgo='
    scripted.face.settings.describe.mockResolvedValue(remoteOk({
      writable: true, hasDocument: false,
      namespaces: wireNamespaces().map(view => view.ns === 'llm-pi-ai'
        ? { ...view, value: { providers: { openai: { apiKeyEnv: 'OPENAI_API_KEY', icon } } } }
        : view),
    }))
    scripted.face.llm.listConfigurableProviders.mockResolvedValue(remoteOk([
      {
        provider: 'openai', displayName: 'OpenAI', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'openai'],
        baseURL: 'https://proxy.example/v1',
      },
    ]))
    await mountFace(scripted)
    const card = document.querySelector<HTMLElement>('[data-settings-row="provider:openai"]')!
    expect(card.querySelector('img')?.getAttribute('src')).toBe(icon)
    fireEvent.click(menuOf(OPENAI))
    fireEvent.click(screen.getByRole('menuitem', { name: en.duplicate }))
    expect(screen.getByLabelText<HTMLInputElement>(en.baseUrl).value).toBe('https://proxy.example/v1')
  })

  it('AC-12 offers no add action in an empty read-only page', async () => {
    const scripted = scriptedFace()
    scripted.face.llm.listConfigurableProviders.mockResolvedValue(remoteOk([
      { provider: 'anthropic', displayName: 'anthropic', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'anthropic'] },
    ]))
    scripted.face.llm.listProviders.mockResolvedValue(remoteOk([]))
    scripted.face.settings.describe.mockResolvedValue(remoteOk({ writable: false, hasDocument: false, namespaces: wireNamespaces() }))
    await mountFace(scripted)
    expect(screen.getByText(en.providersEmpty)).toBeTruthy()
    expect(screen.getAllByRole('button', { name: en.add })).toHaveLength(1)
  })

  it('AC-12 runs one Check all at a time, forgets routes the Host did not check, and reports a refusal', async () => {
    const pending = Promise.withResolvers<{ kind: 'checked'; checks: [] }>()
    const checkAllProviders = vi.fn(() => pending.promise)
    const health = new ProviderHealthStore({ checkProvider: vi.fn<ModelsOperations['checkProvider']>(), checkAllProviders })
    const first = health.checkAll(['openai', 'gone'])
    await health.checkAll(['openai'])
    expect(checkAllProviders).toHaveBeenCalledOnce()
    pending.resolve({ kind: 'checked', checks: [] })
    await first
    expect(health.store.getSnapshot()).toEqual({ checkingAll: false, results: {} })
    const { face } = await mountFace(faceWithEndpoint())
    face.providerHealth.checkAll.mockResolvedValueOnce(remoteFail('health down', 'gateway/internal'))
    fireEvent.click(screen.getByRole('button', { name: en.checkAll }))
    expect((await screen.findAllByRole('img', { name: en.healthFailed })).length).toBeGreaterThan(0)
  })

  it('AC-12 shows an empty state while no provider is configured', async () => {
    const scripted = scriptedFace()
    scripted.face.llm.listConfigurableProviders.mockResolvedValue(remoteOk([
      { provider: 'anthropic', displayName: 'anthropic', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'anthropic'] },
    ]))
    scripted.face.llm.listProviders.mockResolvedValue(remoteOk([]))
    await mountFace(scripted)
    expect(screen.getByText(en.providersEmpty)).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: en.add })[1]!)
    expect(screen.getByRole('list', { name: en.addTitle })).toBeTruthy()
  })
})
