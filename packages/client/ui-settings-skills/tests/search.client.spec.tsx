// @vitest-environment jsdom
/** AC-10: one search field filters the open tab in `rankByName` order, and View shows an installed skill as source text. */
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { fileSizeText, rankByName } from '@squidharness/squid-client-ui-primitives'
import { en } from '../src/client/locales.ts'
import { bundle, installedSkill, renderSection, SKILL_TEXT, skillFile, sourceView } from './fixtures.client.tsx'

afterEach(() => { cleanup() })

function search(query: string): void {
  fireEvent.change(screen.getByRole('searchbox', { name: en.search }), { target: { value: query } })
}

const shownInstalled = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('[data-installed-skill]')].map(element => element.dataset.installedSkill!)

const shownBundles = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('[data-skill-bundle]')].map(element => element.dataset.skillBundle!)

const installed = [
  installedSkill('git-helper', { description: 'Work with repositories' }),
  installedSkill('notes', { description: 'Take notes about pdf files' }),
  installedSkill('pdf-tools', { description: 'Fill forms' }),
]

describe('skills search', () => {
  it('AC-10: the Installed tab shows only matches, by name or description, in rankByName order', () => {
    renderSection({ installed })
    expect(shownInstalled()).toEqual(['git-helper', 'notes', 'pdf-tools'])

    search('pdf')

    const expected = rankByName(installed.map(skill => ({ name: skill.name, label: skill.description })), 'pdf').map(item => item.name)
    expect(expected).toEqual(['pdf-tools', 'notes'])
    expect(shownInstalled()).toEqual(expected)

    search('zzz')
    expect(shownInstalled()).toEqual([])
    expect(screen.getByText(en.noMatches)).toBeTruthy()
  })

  it('AC-10: the Catalog tab keeps the query and shows only sources with a matching bundle', () => {
    renderSection({
      installed,
      sources: [
        sourceView('team', {
          bundles: [bundle('zip', { description: 'Archives' }), bundle('pdf-merge', { description: 'Join files' })],
          invalid: [{ path: 'broken', name: 'pdf-broken', reason: 'too-large' }, { path: 'unnamed', reason: 'frontmatter-missing' }],
        }),
        sourceView('other', { bundles: [bundle('calendar', { description: 'Plan meetings' })] }),
      ],
    })
    search('pdf')
    fireEvent.click(screen.getByRole('tab', { name: en.tabCatalog }))

    expect(screen.getByRole<HTMLInputElement>('searchbox', { name: en.search }).value).toBe('pdf')
    expect(document.querySelector('[data-skill-source="other"]')).toBeNull()
    expect(shownBundles()).toEqual(['pdf-merge'])
    expect(document.querySelector('[data-skill-invalid="broken"]')).not.toBeNull()
    expect(document.querySelector('[data-skill-invalid="unnamed"]')).toBeNull()

    search('unnamed')
    expect(shownBundles()).toEqual([])
    expect(document.querySelector('[data-skill-invalid="unnamed"]')).not.toBeNull()

    search('  ')
    expect(shownBundles()).toEqual(['zip', 'pdf-merge', 'calendar'])

    search('zzz')
    expect(document.querySelector('[data-skill-source]')).toBeNull()
    expect(screen.getByText(en.noMatches)).toBeTruthy()
  })

  it('AC-10: View shows SKILL.md as source text with every file, its size, and its hash', () => {
    const skill = installedSkill('pdf-tools')
    const { actions } = renderSection({ installed: [skill], viewer: { name: 'pdf-tools', file: skillFile(), error: null } })

    const viewer = screen.getByRole('dialog', { name: 'pdf-tools' })
    expect(within(viewer).getByText('https://example.com/team.git')).toBeTruthy()
    const code = viewer.querySelector('pre[data-skill-file="SKILL.md"]')!
    expect(code.textContent).toBe(SKILL_TEXT)
    expect(code.querySelector('b, h1, a')).toBeNull()
    for (const file of skill.files) {
      const fileRow = viewer.querySelector<HTMLElement>(`[data-skill-file-row="${file.path}"]`)!
      expect(within(fileRow).getByText(fileSizeText(file.bytes))).toBeTruthy()
      expect(within(fileRow).getByText(file.sha256)).toBeTruthy()
    }

    fireEvent.click(within(viewer).getByRole('button', { name: /^scripts\/run\.sh/ }))
    expect(actions.openViewerFile).toHaveBeenCalledWith('scripts/run.sh')
    fireEvent.click(within(viewer).getByRole('button', { name: en.close }))
    expect(actions.closeViewer).toHaveBeenCalledOnce()
  })

  it('AC-10: View shows why a file could not be read, and closes when the skill is gone', () => {
    const { store } = renderSection({
      installed: [installedSkill('pdf-tools')],
      viewer: { name: 'pdf-tools', file: null, error: { code: 'skill-catalog/path-outside-bundle', message: 'No such file', details: { path: 'x' } } },
    })
    expect(within(screen.getByRole('dialog', { name: 'pdf-tools' })).getByRole('alert').textContent).toBe('No such file')

    cleanup()
    renderSection({ installed: [], viewer: store.getSnapshot().viewer })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
