// @vitest-environment jsdom
/** AC-7, AC-8, AC-9: the Installed tab's rows, their switch, their warnings, and Remove in the ⋯ menu behind a confirmation. */
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { en } from '../src/client/locales.ts'
import { installedSkill, renderSection, sid } from './fixtures.client.tsx'

afterEach(() => { cleanup() })

function row(name: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-installed-skill="${name}"]`)
  if (element === null) throw new Error(`no row for ${name}`)
  return element
}

/** Choose Remove in a row's ⋯ menu, which opens its confirmation. */
function chooseRemove(name: string): void {
  fireEvent.click(within(row(name)).getByRole('button', { name: `More actions for ${name}` }))
  fireEvent.click(screen.getByRole('menuitem', { name: en.remove }))
}

describe('installed skills', () => {
  it('AC-7: a row shows its source, commit, and install time, and its switch enables or disables it', () => {
    const installedAt = '2026-12-01T10:00:00.000Z'
    const { actions } = renderSection({
      installed: [
        installedSkill('pdf-tools', { origin: { kind: 'git', url: 'https://example.com/team.git', ref: 'v1', commit: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0' } }),
        installedSkill('notes', { enabled: false, sourceId: sid('dir'), origin: { kind: 'local', path: '/srv/skills' } }),
      ],
    })

    expect(within(row('pdf-tools')).getByText(
      `https://example.com/team.git · v1 · Commit a1b2c3d4e5f6 · Installed ${new Date(installedAt).toLocaleString()}`,
    )).toBeTruthy()
    expect(within(row('notes')).getByText(`/srv/skills · Installed ${new Date(installedAt).toLocaleString()}`)).toBeTruthy()
    expect(within(row('pdf-tools')).getByText('pdf-tools description')).toBeTruthy()

    fireEvent.click(within(row('pdf-tools')).getByRole('switch', { name: 'Enable pdf-tools' }))
    fireEvent.click(within(row('notes')).getByRole('switch', { name: 'Enable notes' }))
    expect(actions.setEnabled.mock.calls).toEqual([['pdf-tools', false], ['notes', true]])
  })

  it('AC-7: Remove asks for a confirmation naming the skill, and cancel changes nothing', () => {
    const { actions } = renderSection({ installed: [installedSkill('pdf-tools'), installedSkill('notes')] })

    chooseRemove('pdf-tools')
    const confirm = screen.getByRole('dialog', { name: 'Remove pdf-tools?' })
    expect(within(confirm).getByText(en.confirmRemoveDescription)).toBeTruthy()
    fireEvent.click(within(confirm).getByRole('button', { name: en.cancel }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(actions.remove).not.toHaveBeenCalled()
  })

  it('AC-7: confirming the removal removes that skill only', () => {
    const { actions, view } = renderSection({ installed: [installedSkill('pdf-tools'), installedSkill('notes')] })

    chooseRemove('notes')
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Remove notes?' })).getByRole('button', { name: en.remove }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.querySelector('[data-installed-skill="notes"]')).toBeNull()
    view.unmount()
    expect(actions.remove.mock.calls).toEqual([['notes']])
  })

  it('AC-7: a skill whose change is in flight locks its switch and Remove, and View stays open', () => {
    const { actions } = renderSection({ installed: [installedSkill('pdf-tools')], pending: ['skill:pdf-tools'] })

    expect(within(row('pdf-tools')).getByRole<HTMLButtonElement>('switch').disabled).toBe(true)
    expect(within(row('pdf-tools')).getByRole<HTMLButtonElement>('button', { name: 'More actions for pdf-tools' }).disabled).toBe(true)
    fireEvent.click(within(row('pdf-tools')).getByRole('button', { name: en.view }))
    expect(actions.openViewer).toHaveBeenCalledWith('pdf-tools')
  })

  it('AC-7: a skill whose source was removed stays installed and says so', () => {
    renderSection({ installed: [installedSkill('pdf-tools', { sourceRemoved: true }), installedSkill('notes')] })

    expect(within(row('pdf-tools')).getByText(en.sourceRemoved)).toBeTruthy()
    expect(within(row('notes')).queryByText(en.sourceRemoved)).toBeNull()
  })

  it('AC-8: a shadowed skill names the winning source and view', () => {
    renderSection({
      installed: [installedSkill('pdf-tools', {
        shadowedBy: [
          { view: 'global', source: 'user-squid', provider: 'filesystem' },
          { view: 'coder', source: 'user-agents', provider: 'filesystem' },
        ],
      })],
    })

    expect(within(row('pdf-tools')).getByText('Shadowed by user-squid in every agent')).toBeTruthy()
    expect(within(row('pdf-tools')).getByText('Shadowed by user-agents in coder')).toBeTruthy()
  })

  it('AC-9: a modified skill shows "Modified on disk" with the affected paths', () => {
    renderSection({
      installed: [
        installedSkill('pdf-tools', { status: 'modified', modifiedPaths: ['SKILL.md', 'extra.txt'] }),
        installedSkill('notes'),
      ],
    })

    const alert = within(row('pdf-tools')).getByRole('alert')
    expect(alert.textContent).toBe(`${en.modified} Withheld from agents until you reinstall or remove it. Changed: SKILL.md, extra.txt`)
    expect(row('pdf-tools').dataset.status).toBe('modified')
    expect(within(row('notes')).queryByRole('alert')).toBeNull()
  })

  it('AC-7: an empty ledger points to the Catalog tab', () => {
    renderSection()

    expect(screen.getByText(en.installedEmpty)).toBeTruthy()
  })
})
