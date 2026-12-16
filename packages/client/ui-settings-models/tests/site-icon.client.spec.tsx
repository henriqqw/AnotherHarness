// @vitest-environment jsdom
/** "Use site icon" and "Remove icon" in a pi-ai provider's editor (client/0004 AC-17). */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SiteIconControls } from '../src/client/SiteIconControls.tsx'
import type { SiteIconControlsProps } from '../src/client/SiteIconControls.tsx'
import type { SiteIconOutcome } from '../src/client/health.ts'
import type { SettingsNamespaceView } from '@anotherharness/ah-api-remotes/client'
import type { ModelsOperations, SettingsWriteOutcome } from '../src/client/operations.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const ICON = 'data:image/png;base64,iVBORw0KGgo='
const WRITTEN: SettingsWriteOutcome = { kind: 'written', view: {} as SettingsNamespaceView }

function mount(props: Partial<SiteIconControlsProps> = {}, written: SettingsWriteOutcome = WRITTEN) {
  const writeSettings = vi.fn<ModelsOperations['writeSettings']>(() => Promise.resolve(written))
  const reload = vi.fn(() => Promise.resolve())
  const fetchIcon = vi.fn(() => Promise.resolve<SiteIconOutcome>({ kind: 'icon', icon: ICON }))
  const operations: ModelsOperations = {
    describeCredential: vi.fn(() => Promise.resolve(undefined)),
    storeCredential: vi.fn(() => Promise.resolve(undefined)),
    removeCredential: vi.fn(() => Promise.resolve(undefined)),
    writeSettings,
    discoverModels: vi.fn(() => Promise.resolve({ kind: 'found' as const, models: [] })),
  }
  const view = render(
    <SiteIconControls
      settingsNs="llm-pi-ai"
      settingsPath={['providers', 'acme']}
      icon={undefined}
      fetchIcon={fetchIcon}
      operations={operations}
      reload={reload}
      readOnly={false}
      t={key => en[key]}
      {...props}
    />,
  )
  return { view, writeSettings, reload, fetchIcon }
}

describe('SiteIconControls', () => {
  it('AC-17 fetches only on click and stores the returned data URI in the profile icon', async () => {
    const { writeSettings, reload, fetchIcon } = mount()
    expect(fetchIcon).not.toHaveBeenCalled()
    expect(screen.getByText(en.siteIconHint)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.siteIcon }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.siteIconFetching }).disabled).toBe(true)
    await waitFor(() => { expect(reload).toHaveBeenCalledOnce() })
    expect(fetchIcon).toHaveBeenCalledOnce()
    expect(writeSettings).toHaveBeenCalledWith(
      'llm-pi-ai', [{ op: 'set', path: ['providers', 'acme', 'icon'], value: ICON }], undefined,
    )
  })

  it.each([
    ['siteIconNotFound'], ['siteIconUnsupported'], ['siteIconTooLarge'], ['siteIconUnreachable'],
  ] as const)('AC-17 shows %s and stores nothing', async (key) => {
    const { writeSettings } = mount({ fetchIcon: () => Promise.resolve({ kind: 'failed', key }) })
    fireEvent.click(screen.getByRole('button', { name: en.siteIcon }))
    expect((await screen.findByRole('alert')).textContent).toBe(en[key])
    expect(writeSettings).not.toHaveBeenCalled()
  })

  it('AC-17 removes a stored icon by unsetting the field', async () => {
    const { writeSettings, reload } = mount({ icon: ICON, fetchIcon: undefined })
    expect(screen.queryByRole('button', { name: en.siteIcon })).toBeNull()
    expect(screen.queryByText(en.siteIconHint)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en.siteIconRemove }))
    await waitFor(() => { expect(reload).toHaveBeenCalledOnce() })
    expect(writeSettings).toHaveBeenCalledWith(
      'llm-pi-ai', [{ op: 'unset', path: ['providers', 'acme', 'icon'] }], undefined,
    )
  })

  it('AC-17 reports a refused write and does not reload', async () => {
    const { reload } = mount({}, { kind: 'refused', message: 'read-only document' })
    fireEvent.click(screen.getByRole('button', { name: en.siteIcon }))
    await screen.findByText('read-only document')
    expect(reload).not.toHaveBeenCalled()
  })

  it('renders nothing without an icon or a way to fetch one, and locks in a read-only deployment', () => {
    const { view } = mount({ fetchIcon: undefined })
    expect(view.container.textContent).toBe('')
    cleanup()
    mount({ icon: ICON, readOnly: true })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.siteIcon }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.siteIconRemove }).disabled).toBe(true)
  })
})
