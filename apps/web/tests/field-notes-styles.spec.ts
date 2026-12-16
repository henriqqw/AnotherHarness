/**
 * The sidebar and Settings markers, carried from the "Field Notes" restyle
 * (specs/client/0003) into the retro terminal identity (specs/client/0005):
 * the signal-red active marker, ink selection, status glyphs, pixel titles and
 * effect-free rules.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string): string => readFileSync(new URL(`../../../packages/client/${path}`, import.meta.url), 'utf8')

/**
 * Return the declarations of the first rule whose selector list is exactly `selector`.
 * @param css - Stylesheet source.
 * @param selector - Selector text as written before `{`.
 * @returns the declaration block body.
 */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`(?:^|\\n)${escaped} \\{\\n([\\s\\S]*?)\\n\\}`).exec(css)
  if (!match) throw new Error(`rule ${selector} is missing`)
  return match[1]!
}

const SIDEBAR = read('ui-sidebar/src/client/SidebarRoot.module.css')
const ROWS = read('ui-workspace/src/client/rows/Rows.module.css')
const BROWSER = read('ui-workspace/src/client/rows/WorkspaceBrowser.module.css')
const HERO = read('ui-conversation/src/client/skeleton/HeroShell.module.css')
const SETTINGS = read('ui-settings-general/src/client/SettingsRoot.module.css')
const APPEARANCE = read('ui-theme/src/client/AppearanceRow.module.css')
const MODELS = read('ui-settings-models/src/client/ModelsSection.module.css')
const PRESETS = read('ui-agent-preset/src/client/AgentPresetSection.module.css')
const INVENTORY = read('ui-settings-plugin-inventory/src/client/PluginInventorySettingsTab.module.css')

describe('sidebar', () => {
  it('AC-5 fills New session with the primary button and marks the active panel, workspace and session', () => {
    expect(rule(SIDEBAR, '.newSession')).toContain('background: var(--dsw-alias-button-primary-fill)')
    expect(rule(SIDEBAR, '.newSession')).toContain('color: var(--dsw-alias-label-primary-foreground)')
    expect(SIDEBAR).not.toMatch(/\[data-platform='darwin'\]\) \.newSession/)
    expect(rule(SIDEBAR, '.panelRow.panelActive::after')).toContain('background: var(--dsw-alias-brand-marker)')
    expect(rule(ROWS, '.folderActive .marker')).toContain('--workspace-accent: var(--dsw-alias-brand-marker)')
    expect(rule(ROWS, '.folderActive .marker')).toContain('background: var(--workspace-accent)')
    expect(rule(ROWS, '.sessionRow.selected')).toContain('border-inline-start: 2px solid var(--dsw-alias-brand-marker)')
    const label = rule(BROWSER, '.sectionLabel')
    expect(label).toContain('font-family: var(--ds-font-family-code)')
    expect(label).toContain('text-transform: uppercase')
  })
})

describe('settings', () => {
  it('AC-7 selects with a text-coloured border and shows provider status as glyphs', () => {
    expect(rule(APPEARANCE, '.selected')).toContain('border: 2px solid var(--dsw-alias-label-primary)')
    expect(rule(APPEARANCE, '.selected::after')).toContain('background: var(--dsw-alias-brand-marker)')
    expect(rule(PRESETS, '.cardActive')).toContain('solid var(--dsw-alias-label-primary)')
    // specs/client/0005 AC-13: status is a painted glyph, not a coloured dot.
    expect(rule(MODELS, '.statusGlyph[data-glyph]::before')).toContain('content: attr(data-glyph)')
    expect(rule(MODELS, ".statusGlyph[data-tone='bad'],\n.statusGlyph[data-tone='missing']")).toContain('var(--dsw-alias-state-error-primary)')
    expect(MODELS).not.toMatch(/\.credentialDot|\.statusDot/)
    expect(rule(MODELS, '.rowTag')).toContain('font-family: var(--ds-font-family-code)')
    // The page title is display type: Pixelify Sans at 24px (specs/client/0005).
    expect(rule(SETTINGS, '.navTitle')).toContain('font-family: var(--dsw-font-family-brand)')
    expect(rule(SETTINGS, '.navTitle')).toContain('font-size: 24px')
    // The Settings shell's active page carries no marker (specs/client/0004 AC-2).
    expect(SETTINGS).not.toContain('.navCell.active::after')
  })
})

/** Rules this spec added or rewrote; none may carry a decorative effect. */
const RESTYLED: [string, string, string[]][] = [
  ['sidebar', SIDEBAR, ['.newSession', '.newSession:hover', '.panelRow', '.panelRow.panelActive', '.panelRow.panelActive::after', '.newSessionShortcut']],
  ['rows', ROWS, ['.sessionRow.selected', '.marker', '.folderActive .marker', '.time']],
  ['browser', BROWSER, ['.sectionLabel']],
  ['hero', HERO, ['.headline', '.titleGroup', '.eyebrow', '.eyebrow::before', '.title,\n.titleAccent', '.titleAccent', '.capabilities', '.previewBadge']],
  ['settings', SETTINGS, ['.navTitle', '.navCell', '.navCell.active']],
  ['appearance', APPEARANCE, ['.title', '.themeCube', '.selected', '.selected::after']],
  ['models', MODELS, ['.title', '.rows', '.rowCard', '.rowCard + .rowCard', '.rowTag', '.statusGlyph', '.statusGlyph[data-glyph]::before']],
  ['presets', PRESETS, ['.cards', '.cardActive', '.cardBroken']],
  ['inventory', INVENTORY, ['.card.open', '.card.failedCard', '.groupTitle']],
]

describe.each(RESTYLED)('%s', (_name, css, selectors) => {
  it.each(selectors)('AC-8 keeps %s free of gradients, blur and glow', (selector) => {
    const body = rule(css, selector)
    expect(body).not.toMatch(/gradient\(|blur\(|backdrop-filter|box-shadow|text-shadow|filter:/)
  })
})
