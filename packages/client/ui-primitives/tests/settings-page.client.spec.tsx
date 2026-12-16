// @vitest-environment jsdom
/** The Settings page shell, cards, rows, and empty state (spec client/0004 AC-7, AC-11). */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { EmptyState, ResetButton, SettingsCard, SettingsPage, SettingsRow, SettingsSection } from '../src/index.ts'

afterEach(cleanup)

const pageCss = readFileSync(resolve('packages/client/ui-primitives/src/settings-page/SettingsPage.module.css'), 'utf8')
const cardCss = readFileSync(resolve('packages/client/ui-primitives/src/settings-page/SettingsCard.module.css'), 'utf8')

/** Declarations of one rule, by exact selector. */
function rule(css: string, selector: string): string {
  const match = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)
  if (match === null) throw new Error(`no rule ${selector}`)
  return match[1]!
}

describe('SettingsPage', () => {
  it('AC-7 renders the title, one-line description, top-right action, section headers, cards, and empty states', () => {
    render(
      <SettingsPage title="Models" description="Providers and keys." action={<button type="button">Add provider</button>}>
        <SettingsSection title="Providers" description="Connected providers." action={<button type="button">Check all</button>}>
          <SettingsCard anchor="provider:openai" title="OpenAI" description="Connected." badge={<span>Default</span>} actions={<button type="button">More</button>}>
            <span>body</span>
          </SettingsCard>
        </SettingsSection>
        <SettingsSection title="Combos">
          <EmptyState icon={<svg />} title="No combos yet" description="Group models." action={<button type="button">Add combo</button>} />
        </SettingsSection>
      </SettingsPage>,
    )
    const page = screen.getByRole('region', { name: 'Models' })
    expect(screen.getByRole('heading', { level: 2, name: 'Models' })).toBeTruthy()
    const header = page.querySelector('header')!
    expect(within(header).getByText('Providers and keys.')).toBeTruthy()
    expect(within(header).getByRole('button', { name: 'Add provider' })).toBeTruthy()
    expect(screen.getAllByRole('heading', { level: 3 }).map(node => node.textContent)).toEqual(['Providers', 'Combos'])
    expect(screen.getByRole('region', { name: 'Providers' }).textContent).toContain('Connected providers.')
    expect(page.querySelector('[data-settings-row="provider:openai"]')?.textContent).toContain('OpenAI')
    expect(page.querySelector('[data-empty-state]')?.textContent).toContain('No combos yet')
  })

  it('AC-7 keeps one scroll area: the page never scrolls itself and its header sticks', () => {
    expect(pageCss).not.toMatch(/\boverflow(?:-[xy])?:/)
    expect(rule(pageCss, '.header')).toMatch(/position: sticky;[\s\S]*top: 0;/)
  })

  it('omits empty optional parts', () => {
    render(
      <SettingsPage title="Usage" description="">
        <SettingsSection title="Totals" description="" />
        <SettingsCard><span>only body</span></SettingsCard>
        <SettingsCard title="Header only" />
        <EmptyState title="Nothing" description="" />
      </SettingsPage>,
    )
    expect(document.querySelectorAll('p')).toHaveLength(1)
    expect(screen.getByText('only body')).toBeTruthy()
    expect(screen.getByText('Header only')).toBeTruthy()
  })
})

describe('SettingsCard and SettingsRow', () => {
  it('AC-11 offers one badge seat per card and row', () => {
    render(
      <>
        <SettingsCard title="DeepSeek" badge={<span data-testid="badge">Default</span>} />
        <SettingsRow label="Theme" badge={<span data-testid="badge">New</span>} />
      </>,
    )
    for (const badge of screen.getAllByTestId('badge')) expect(badge.parentElement?.children).toHaveLength(1)
  })

  it('draws a header for an icon or a badge alone', () => {
    const { container } = render(
      <>
        <SettingsCard icon={<svg data-testid="glyph" />}>body</SettingsCard>
        <SettingsCard badge={<span data-testid="lone-badge">Beta</span>} />
      </>,
    )
    expect(screen.getByTestId('glyph')).toBeTruthy()
    expect(screen.getByTestId('lone-badge')).toBeTruthy()
    expect(container.querySelectorAll('[data-settings-row]')).toHaveLength(0)
  })

  it('specs/client/0005 AC-13 embeds the card title in the top border as a btop panel legend', () => {
    const { container } = render(
      <>
        <SettingsCard title="OpenAI" description="Connected." badge={<span>Default</span>} />
        <SettingsCard><span>untitled</span></SettingsCard>
      </>,
    )
    const [titled, untitled] = [...container.children] as HTMLElement[]
    const legend = titled!.querySelector('[data-panel-title]')!
    expect(legend.parentElement).toBe(titled)
    expect(legend.textContent).toBe('OpenAIDefault')
    expect(titled!.firstElementChild).toBe(legend)
    expect(untitled!.querySelector('[data-panel-title]')).toBeNull()
    const legendRule = rule(cardCss, '.legend')
    expect(legendRule).toMatch(/margin: -\d+px/)
    expect(legendRule).toContain('background: var(--dsw-alias-settings-card-fill)')
    expect(rule(cardCss, '.card')).toContain('border-radius: var(--dsw-radius-xs)')
  })

  it('AC-11 wraps a long title instead of truncating it', () => {
    const title = rule(cardCss, '.title,\n.label')
    expect(title).toContain('overflow-wrap: anywhere')
    expect(cardCss).not.toMatch(/text-overflow|white-space: nowrap/)
    expect(pageCss).not.toMatch(/text-overflow|white-space: nowrap/)
  })

  it('renders a row with its anchor, description, control, and a Reset only when offered', () => {
    const onReset = vi.fn()
    const { rerender } = render(<SettingsRow anchor="font-size" label="Font size" description="Text size." control={<input aria-label="size" />} reset={{ label: 'Reset', onReset }} />)
    const row = document.querySelector('[data-settings-row="font-size"]')!
    expect(row.textContent).toContain('Text size.')
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(onReset).toHaveBeenCalledTimes(1)
    rerender(<SettingsRow label="Font size" control={<input aria-label="size" />} />)
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull()
  })

  it('AC-18 names a Reset button after its row', () => {
    const onReset = vi.fn()
    render(<ResetButton label="Reset" ariaLabel="Reset Appearance" onReset={onReset} />)
    const button = screen.getByRole('button', { name: 'Reset Appearance' })
    expect(button.textContent).toBe('Reset')
    expect(button.hasAttribute('data-settings-reset')).toBe(true)
    fireEvent.click(button)
    expect(onReset).toHaveBeenCalledTimes(1)
  })
})
