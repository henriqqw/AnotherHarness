// @vitest-environment jsdom
/** AC-1, AC-3: the Add source form, each source's refresh state and listing, and the section's own states. */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { en } from '../src/client/locales.ts'
import { bundle, renderSection, sid, sourceView } from './fixtures.client.tsx'

afterEach(() => { cleanup() })

function openCatalog(): void {
  fireEvent.click(screen.getByRole('tab', { name: en.tabCatalog }))
}

function card(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-skill-source="${id}"]`)
  if (element === null) throw new Error(`no card for ${id}`)
  return element
}

/** Choose Remove source in a source's ⋯ menu, which opens its confirmation. */
function chooseRemove(id: string): void {
  fireEvent.click(within(card(id)).getByRole('button', { name: `More actions for ${id}` }))
  fireEvent.click(screen.getByRole('menuitem', { name: en.removeSource }))
}

const form = (): HTMLElement => screen.getByRole('form', { name: en.addSource })

describe('catalog sources', () => {
  it('AC-1: the form saves a Git URL with an optional ref, or a folder path, and clears itself', async () => {
    const { actions } = renderSection()
    openCatalog()
    const submit = within(form()).getByRole<HTMLButtonElement>('button', { name: en.addSource })
    expect(submit.disabled).toBe(true)

    fireEvent.change(within(form()).getByRole('textbox', { name: en.gitUrl }), { target: { value: ' https://example.com/team.git ' } })
    fireEvent.change(within(form()).getByRole('textbox', { name: en.gitRef }), { target: { value: ' v1 ' } })
    fireEvent.click(submit)
    await waitFor(() => { expect(actions.addSource).toHaveBeenCalledOnce() })
    expect(actions.addSource).toHaveBeenLastCalledWith({ kind: 'git', url: 'https://example.com/team.git', ref: 'v1' })
    await waitFor(() => { expect(within(form()).getByRole<HTMLInputElement>('textbox', { name: en.gitUrl }).value).toBe('') })
    expect(within(form()).getByRole<HTMLInputElement>('textbox', { name: en.gitRef }).value).toBe('')

    fireEvent.change(within(form()).getByRole('textbox', { name: en.gitUrl }), { target: { value: 'git@example.com:team/skills.git' } })
    fireEvent.click(submit)
    await waitFor(() => { expect(actions.addSource).toHaveBeenLastCalledWith({ kind: 'git', url: 'git@example.com:team/skills.git' }) })

    fireEvent.click(within(form()).getByRole('tab', { name: en.kindLocal }))
    expect(within(form()).queryByRole('textbox', { name: en.gitRef })).toBeNull()
    fireEvent.change(within(form()).getByRole('textbox', { name: en.folderPath }), { target: { value: '/srv/skills' } })
    fireEvent.click(submit)
    await waitFor(() => { expect(actions.addSource).toHaveBeenLastCalledWith({ kind: 'local', path: '/srv/skills' }) })
  })

  it('AC-1: a refused source shows its reason beside the form and keeps the input', async () => {
    const { actions } = renderSection()
    actions.addSource.mockResolvedValueOnce({ code: 'skill-catalog/invalid-source', message: 'refused', details: { reason: 'user-info' } })
    openCatalog()

    fireEvent.change(within(form()).getByRole('textbox', { name: en.gitUrl }), { target: { value: 'https://me:secret@example.com/x.git' } })
    fireEvent.click(within(form()).getByRole('button', { name: en.addSource }))

    expect((await within(form()).findByRole('alert')).textContent).toBe(en['source.user-info'])
    expect(within(form()).getByRole<HTMLInputElement>('textbox', { name: en.gitUrl }).value).toBe('https://me:secret@example.com/x.git')

    fireEvent.click(within(form()).getByRole('tab', { name: en.kindLocal }))
    expect(within(form()).queryByRole('alert')).toBeNull()
  })

  it('AC-1: a new source shows "Not refreshed", and removing one asks first', () => {
    const { actions, view } = renderSection({
      sources: [sourceView('team'), sourceView('dir', { source: { id: sid('dir'), kind: 'local', path: '/srv/skills' } })],
    })
    openCatalog()

    expect(within(card('team')).getByText(en.notRefreshed)).toBeTruthy()
    expect(within(card('team')).getByText('https://example.com/team.git')).toBeTruthy()
    expect(within(card('dir')).getByText('/srv/skills')).toBeTruthy()

    chooseRemove('dir')
    const confirm = screen.getByRole('dialog', { name: 'Remove source dir?' })
    expect(within(confirm).getByText(en.confirmRemoveSourceDescription)).toBeTruthy()
    fireEvent.click(within(confirm).getByRole('button', { name: en.cancel }))
    expect(actions.removeSource).not.toHaveBeenCalled()

    chooseRemove('dir')
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Remove source dir?' })).getByRole('button', { name: en.removeSource }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.querySelector('[data-skill-source="dir"]')).toBeNull()
    view.unmount()
    expect(actions.removeSource.mock.calls).toEqual([[sid('dir')]])
  })

  it('AC-1: a removal in flight locks that source\'s Remove', () => {
    renderSection({ sources: [sourceView('team')], pending: ['source:team'] })
    openCatalog()

    expect(within(card('team')).getByRole<HTMLButtonElement>('button', { name: 'More actions for team' }).disabled).toBe(true)
  })

  it('AC-1: no sources yet invites adding one', () => {
    renderSection()
    openCatalog()

    expect(screen.getByText(en.sourcesEmpty)).toBeTruthy()
  })
})

describe('catalog listing', () => {
  it('AC-3: a refreshed source shows its commit, refresh time, valid bundles with size, and invalid bundles with their reason', () => {
    const refreshedAt = '2026-12-10T08:30:00.000Z'
    renderSection({
      sources: [sourceView('team', {
        source: { id: sid('team'), kind: 'git', url: 'https://example.com/team.git', ref: 'main' },
        refresh: { refreshedAt, commit: 'f00dbabe1234567890f00dbabe1234567890f00d' },
        bundles: [bundle('pdf-tools', { files: 1, bytes: 512 }), bundle('zip', { files: 3, bytes: 4096 })],
        invalid: [{ path: 'linked', name: 'linked', reason: 'symbolic-link' }],
      })],
    })
    openCatalog()

    expect(within(card('team')).getByText('https://example.com/team.git · main')).toBeTruthy()
    expect(within(card('team')).getByText(`Refreshed ${new Date(refreshedAt).toLocaleString()} · Commit f00dbabe1234`)).toBeTruthy()
    const pdf = document.querySelector<HTMLElement>('[data-skill-bundle="pdf-tools"]')!
    expect(within(pdf).getByText('pdf-tools description')).toBeTruthy()
    expect(within(pdf).getByText('1 file · 512B')).toBeTruthy()
    expect(within(document.querySelector<HTMLElement>('[data-skill-bundle="zip"]')!).getByText('3 files · 4.0KB')).toBeTruthy()
    const invalid = document.querySelector<HTMLElement>('[data-skill-invalid="linked"]')!
    expect(within(invalid).getByText(en['bundle.symbolic-link'])).toBeTruthy()
    expect(within(card('team')).getByText(en.notInstallable)).toBeTruthy()
  })

  it('AC-3: a folder source shows its refresh time without a commit', () => {
    const refreshedAt = '2026-12-10T08:30:00.000Z'
    renderSection({ sources: [sourceView('dir', { source: { id: sid('dir'), kind: 'local', path: '/srv/skills' }, refresh: { refreshedAt } })] })
    openCatalog()

    expect(within(card('dir')).getByText(`Refreshed ${new Date(refreshedAt).toLocaleString()}`)).toBeTruthy()
  })

  it('AC-3: Refresh runs for that source, and a failed refresh shows its error beside the kept listing', () => {
    const { actions } = renderSection({
      sources: [
        sourceView('team', {
          refresh: { refreshedAt: '2026-12-10T08:30:00.000Z', error: { code: 'skill-catalog/git-unavailable', message: 'Git is missing', failedAt: '2026-12-11T08:30:00.000Z' } },
          bundles: [bundle('pdf-tools')],
        }),
        sourceView('other'),
      ],
      pending: ['refresh:other'],
    })
    openCatalog()

    expect(within(card('team')).getByRole('alert').textContent).toBe(en['error.git-unavailable'])
    expect(document.querySelector('[data-skill-bundle="pdf-tools"]')).not.toBeNull()
    fireEvent.click(within(card('team')).getByRole('button', { name: en.refresh }))
    expect(actions.refresh).toHaveBeenCalledWith(sid('team'))
    expect(within(card('other')).getByRole<HTMLButtonElement>('button', { name: en.refreshing }).disabled).toBe(true)
  })

  it('AC-3: a source that cannot be listed says why', () => {
    renderSection({
      sources: [
        sourceView('clone', { unavailable: { code: 'skill-catalog/refresh-required', message: 'Refresh this source to list its skills' } }),
        sourceView('gone', { unavailable: { code: 'skill-catalog/invalid-source', message: 'The folder /srv/gone does not exist' } }),
      ],
    })
    openCatalog()

    expect(within(card('clone')).getByText(en['error.refresh-required'])).toBeTruthy()
    expect(within(card('gone')).getByText(en['error.source-unavailable'])).toBeTruthy()
  })

  it('AC-3: each valid bundle shows whether it installs, updates, is installed, or its name is in use', () => {
    renderSection({
      sources: [sourceView('team', {
        bundles: [bundle('a'), bundle('b', { state: 'update' }), bundle('c', { state: 'installed' }), bundle('d', { state: 'name-taken' })],
      })],
    })
    openCatalog()

    const action = (name: string) => within(document.querySelector<HTMLElement>(`[data-skill-bundle="${name}"]`)!)
    expect(action('a').getByRole('button', { name: en.install })).toBeTruthy()
    expect(action('b').getByRole('button', { name: en.update })).toBeTruthy()
    expect(action('c').getByText(en.installed)).toBeTruthy()
    expect(action('c').queryByRole('button')).toBeNull()
    expect(action('d').getByText(en.nameTaken)).toBeTruthy()
    expect(action('d').queryByRole('button')).toBeNull()
  })
})

describe('section states', () => {
  it('reads the catalog once on mount and shows loading until it is ready', () => {
    const { actions, store } = renderSection({ status: 'loading' })

    expect(actions.load).toHaveBeenCalledOnce()
    expect(screen.getByText(en.loading)).toBeTruthy()
    act(() => { store.set({ ...store.getSnapshot(), status: 'ready' }) })
    expect(screen.getByText(en.installedEmpty)).toBeTruthy()
  })

  it('shows a failed read instead of the tab, and a refused action above it', () => {
    const { store } = renderSection({ status: 'error', error: { code: 'gateway/internal', message: 'The Host is unreachable' } })

    expect(screen.getByRole('alert').textContent).toBe('The Host is unreachable')
    expect(screen.queryByText(en.loading)).toBeNull()
    expect(screen.queryByText(en.installedEmpty)).toBeNull()

    act(() => {
      store.set({
        ...store.getSnapshot(), status: 'ready', error: null,
        notice: { code: 'skill-catalog/name-taken', message: 'taken', details: { name: 'pdf-tools', sourceId: 'team' } },
      })
    })
    expect(screen.getByRole('alert').textContent).toBe('A skill named pdf-tools is already installed from team.')
  })
})
