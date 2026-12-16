/**
 * The retro terminal identity across every client stylesheet (specs/client/0005
 * AC-8 to AC-12): component sheets in `packages/client`, the experimental
 * client UIs, and the Web shell paint only theme tokens, carry no decorative
 * effects, keep the signal red on its allowed selectors, use the theme font
 * stacks, and step their looping ornament under a reduced-motion rule.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { packageFiles, packageStylesheets, parseRules, type CssRule } from './stylesheet-scan.ts'

/** Repo-relative path below `packages/`, `/`-separated. */
function short(file: string): string {
  return file.slice(file.indexOf('/packages/') + '/packages/'.length)
}

/** Component stylesheets: every client sheet except the theme's own token sheets. */
const SHEETS = packageStylesheets().filter(file => (file.includes('/packages/client/') && file.includes('/src/') && !file.includes('/ui-theme/src/styles/'))
  || (file.includes('/packages/experimental/') && file.includes('/src/client/')))

/**
 * Sheets that paint before the theme arrives own a fallback palette: the
 * framework-free boot page and the shell's mount defaults (0005 AC-2 boot paint).
 */
const BOOT_SHEETS = new Set(['client/web/src/boot-page.module.css', 'client/web/src/base.css'])

const css = new Map(SHEETS.map(file => [short(file), readFileSync(file, 'utf8')]))
const rules = new Map([...css].map(([file, text]) => [file, parseRules(text)]))

/** Alpha masks fade overflow; their gradient and `#000` stops are coverage, not paint. */
const MASK = /^(?:-webkit-)?mask(?:-image)?$/

/** Declarations of every rule, flattened with their file and selector. */
function* declarationsOf(file: string): Generator<{ selector: string; property: string; value: string }> {
  for (const rule of rules.get(file) ?? []) {
    for (const [property, value] of rule.declarations) yield { selector: rule.selectors.join(', '), property, value }
  }
}

/**
 * Drop every balanced `var(...)` call, so only literal text written outside a
 * token reference remains.
 * @param value - declaration value.
 * @returns the value without its var() calls.
 */
function withoutVars(value: string): string {
  let out = ''
  for (let index = 0; index < value.length; index += 1) {
    if (value.startsWith('var(', index)) {
      let depth = 0
      for (; index < value.length; index += 1) {
        if (value[index] === '(') depth += 1
        else if (value[index] === ')' && --depth === 0) break
      }
      continue
    }
    out += value.charAt(index)
  }
  return out
}

const LITERAL_COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|(?<![\w-])(?:white|black)(?![\w-])/i

/**
 * Literal colors in one sheet: hex, functional or named colors anywhere a
 * declaration paints, including fallbacks inside var().
 * @param file - short sheet path.
 * @returns `selector: property: value` per violation.
 */
function literalColors(file: string): string[] {
  return [...declarationsOf(file)]
    .filter(({ property, value }) => !MASK.test(property) && LITERAL_COLOR.test(value))
    .map(({ selector, property, value }) => `${selector}: ${property}: ${value}`)
}

/** Custom properties the client defines anywhere: theme sheets, component sheets, and inline styles in source. */
const DEFINED = new Set(packageFiles(name => /\.(?:css|tsx?)$/.test(name))
  .filter(file => (file.includes('/packages/client/') || file.includes('/packages/experimental/')) && !file.includes('/tests/'))
  .flatMap(file => [...readFileSync(file, 'utf8').matchAll(/(--[\w-]+)\s*:|['"`](--[\w-]+)['"`]/g)].map(([, a, b]) => (a ?? b)!)))

/**
 * Theme-namespace tokens a sheet reads but nothing defines.
 * @param file - short sheet path.
 * @returns the undefined token names.
 */
function undefinedTokens(file: string): string[] {
  const text = (css.get(file) ?? '').replace(/\/\*[\s\S]*?\*\//g, ' ')
  return [...new Set([...text.matchAll(/var\(\s*(--(?:dsw|ds)-[\w-]+)/g)].map(([, name]) => name!))]
    .filter(name => !DEFINED.has(name))
}

/** A shadow layer with no blur draws a hairline, rule or ring, not a glow. */
function blurlessLayer(layer: string): boolean {
  const lengths = withoutVars(layer).replace(/\binset\b/, '').trim().split(/\s+/).filter(part => /^-?[\d.]+(?:px)?$/.test(part))
  return lengths.length < 3 || Number.parseFloat(lengths[2]!) === 0
}

/** Theme elevation and shadow tokens are the shared neutral materials. */
const SHADOW_TOKEN = /^var\(--dsw-(?:elevation|shadow)-[\w-]+\)$/

/**
 * Decorative effects in one sheet: painted gradients, literal blur, glow
 * shadows, text shadows and filters.
 * @param file - short sheet path.
 * @returns `selector: property: value` per violation.
 */
function effects(file: string): string[] {
  return [...declarationsOf(file)].filter(({ property, value }) => {
    if (MASK.test(property)) return false
    if (/gradient\(/.test(value)) return true
    if (property === 'backdrop-filter' || property === '-webkit-backdrop-filter') {
      return !/^(?:none|var\(--dsw-(?:menu-backdrop-filter|mask-blur)\))$/.test(value)
    }
    if (property === 'filter') return /blur\(|drop-shadow\(/.test(value)
    if (property === 'text-shadow') return value !== 'none'
    if (property === 'box-shadow') {
      if (value === 'none') return false
      return !value.split(/,(?![^(]*\))/).map(layer => layer.trim())
        .every(layer => SHADOW_TOKEN.test(layer) || blurlessLayer(layer))
    }
    return false
  }).map(({ selector, property, value }) => `${selector}: ${property}: ${value}`)
}

/** Tokens that resolve to the signal red. */
const ACCENT = new RegExp(String.raw`var\(--dsw-(?:alias-brand-(?:primary|marker|accent-text|text)[\w-]*`
  + String.raw`|alias-button-primary-(?:fill|hover|dimmed)|static-brand-signal[\w-]*|alias-onboarding-accent)\)`)

/**
 * Selectors on which 0005 lets the signal red paint: primary actions, the
 * active or selected marker, links, focus-adjacent carets and critical states.
 */
const ACCENT_SELECTOR = new RegExp([
  'active', 'selected', 'selection', 'current', 'checked', 'chosen', 'primary', 'link', 'marker', 'error', 'danger',
  'critical', 'caret', 'cursor', 'prompt', 'running', 'signal', 'pressed', 'newSession', 'send', 'submit', 'progressFilled',
].join('|'), 'i')

/**
 * Marker drawings whose selector names the shape rather than the state; each
 * paints only on the state its comment names.
 */
const ACCENT_MARKERS: Record<string, string[]> = {
  // The highlighted row's signal rule (0006 AC-11) and the palette's.
  'client/ui-commands/src/client/PopupSelectView.module.css': ['.row::before'],
  'client/ui-input-trigger/src/client/MenuView.module.css': ['.item::before'],
  'client/ui-workspace/src/client/palette/CommandPalette.module.css': ['.option::before'],
  // The red `›` prompt gutter of a user message (0006).
  'client/ui-chat/src/client/chat/MessageItem.module.css': ['.bubble::before'],
  // The full context gauge turns signal red at 95% (0006 AC-12).
  'client/ui-conversation/src/client/skeleton/ContextMeter.module.css': [".gauge[data-level='full']"],
  // The signal half of the pixel logotype and its shadow: brand art (0005).
  'client/ui-primitives/src/BrandWordmark.module.css': ['.accent', '.accentShadow'],
  // The toast's one action on the always-dark toast surface.
  'client/ui-primitives/src/Toast.module.css': ['.action'],
  // The onboarding card's signal-red frame (0005 implementation step 5).
  'client/ui-settings-account/src/client/DesktopOnboarding.module.css': ['.card::after'],
  // The pending-update and unread markers on a tab or the sidebar toggle.
  'client/ui-settings-general/src/client/DesktopUpdateIndicator.module.css': ['.badge'],
  // The focused pane of a split view (specs/client/0014): its top rule marks the focused pane.
  'client/ui-layout/src/client/AppFrame.module.css': [".mainRow[data-main-split='split'] > .mainPane[data-main-side='primary'][data-focused]::after"],
  'client/ui-workspace/src/client/split/SplitSessionSeat.module.css': ['.column[data-focused]::after'],
  // The Session drop zone under the pointer during a drag (specs/client/0014).
  'client/ui-workspace/src/client/split/SplitDropOverlay.module.css': ['.zone[data-hot]'],
  // The active tab's top rule (scaled to zero until the tab is active) and the unread marker.
  'client/ui-workspace/src/client/tabs/SessionTabBar.module.css': ['.tab::before', '.unread'],
}

/**
 * Signal-red paint outside the selectors 0005 allows. Links read the link
 * token, and `accent-color` / `caret-color` mark a checked control or a live
 * caret wherever they appear.
 * @param file - short sheet path.
 * @returns `selector: property: value` per violation.
 */
function strayAccent(file: string): string[] {
  const markers = new Set(ACCENT_MARKERS[file] ?? [])
  return [...declarationsOf(file)]
    .filter(({ selector, property, value }) => ACCENT.test(value) && property !== 'accent-color' && property !== 'caret-color'
      && !ACCENT_SELECTOR.test(selector) && !markers.has(selector))
    .map(({ selector, property, value }) => `${selector}: ${property}: ${value}`)
}

/** Theme font stacks a component may name. */
const FONT_TOKEN = /var\(--(?:dsw-font-family(?:-brand)?|ds-font-family-code|dsw-font-[\w-]+)\b/

/** Selectors on which the pixel display face is allowed: titles, hero, big numbers and wordmarks. */
const DISPLAY_SELECTOR = /title|hero|headline|heading|brand|wordmark|value|h1|copy/i

/**
 * Font declarations that bypass the theme stacks or put the display face on
 * body copy.
 * @param file - short sheet path.
 * @returns `selector: property: value` per violation.
 */
function strayFonts(file: string): string[] {
  return [...declarationsOf(file)].filter(({ selector, property, value }) => {
    if (property === 'font-family') {
      if (value === 'inherit') return false
      if (withoutVars(value).replace(/[\s,]/g, '') !== '') return true
      return !FONT_TOKEN.test(value) || (value.includes('--dsw-font-family-brand') && !DISPLAY_SELECTOR.test(selector))
    }
    if (property === 'font') {
      if (/^(?:inherit|var\([^()]*\))$/.test(value)) return false
      return !FONT_TOKEN.test(value) || withoutVars(value).split(/\s+/)
        .some(part => /^[A-Za-z'"][\w'" -]*$/.test(part) && !/^(?:normal|italic|bold|\d+)$/.test(part))
    }
    return false
  }).map(({ selector, property, value }) => `${selector}: ${property}: ${value}`)
}

/** Keyframe selectors. */
const FRAME = /^(?:from|to|[\d.]+%)$/

/**
 * Looping ornament that moves smoothly, spins, or ignores reduced motion.
 * @param file - short sheet path.
 * @returns one message per violation.
 */
function motion(file: string): string[] {
  const failures: string[] = []
  const text = (css.get(file) ?? '').replace(/\/\*[\s\S]*?\*\//g, ' ')
  const loops = (rules.get(file) ?? []).filter((rule: CssRule) => rule.declarations
    .some(([property, value]) => (property === 'animation' || property === 'animation-iteration-count') && /\binfinite\b/.test(value)))
  for (const rule of loops) {
    const timing = rule.declarations.filter(([property]) => property === 'animation' || property === 'animation-timing-function')
      .map(([, value]) => value).join(' ')
    if (!/steps\(|step-(?:start|end)|--squid-motion-steps/.test(timing)) failures.push(`${rule.selectors.join(', ')}: smooth loop ${timing}`)
  }
  const gated = /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none/.test(text)
    || /@media [^{]*prefers-reduced-motion: no-preference/.test(text)
  if (loops.length > 0 && !gated) failures.push('loops without a reduced-motion rule')
  for (const rule of rules.get(file) ?? []) {
    if (rule.selectors.every(selector => FRAME.test(selector)) && rule.declarations.some(([, value]) => /rotate\(/.test(value))) {
      failures.push(`${rule.selectors.join(', ')}: rotating keyframe`)
    }
  }
  return failures
}

/**
 * Run one check over the corpus.
 * @param check - per-sheet violation finder.
 * @param skip - sheets the check does not cover.
 * @returns violations by sheet, without clean sheets.
 */
function scan(check: (file: string) => string[], skip: ReadonlySet<string> = new Set()): Record<string, string[]> {
  return Object.fromEntries([...css.keys()].filter(file => !skip.has(file))
    .map((file): [string, string[]] => [file, check(file)]).filter(([, failures]) => failures.length > 0))
}

describe('client style corpus', () => {
  it('covers the client packages and the experimental client UIs', () => {
    expect(css.size).toBeGreaterThan(150)
    expect([...css.keys()].some(file => file.startsWith('experimental/'))).toBe(true)
    expect([...css.keys()].some(file => file.startsWith('client/ui-theme/'))).toBe(true)
  })
})

describe('AC-8 theme tokens only', () => {
  it('finds literal colors, fallbacks included, but not mask coverage', () => {
    const sample = '.a { color: #fff; } .b { border: 1px solid var(--x, rgba(0, 0, 0, 0.1)); } .c { mask-image: linear-gradient(#000, transparent); } .d { white-space: nowrap; }'
    rules.set('sample.css', parseRules(sample))
    expect(literalColors('sample.css')).toHaveLength(2)
    rules.delete('sample.css')
  })

  it('paints component sheets with theme tokens, leaving the pre-theme boot palette to the shell', () => {
    expect(scan(literalColors, BOOT_SHEETS)).toEqual({})
  })

  it('reads only theme tokens that something defines', () => {
    expect(scan(undefinedTokens)).toEqual({})
  })
})

describe('AC-9 no decorative effects', () => {
  it('tells glow and paint from hairlines, rings, masks and the shared materials', () => {
    const sample = [
      '.ring { box-shadow: inset 0 0 0 1px var(--a), 0 0 0 2px var(--b); }',
      '.lift { box-shadow: var(--dsw-elevation-panel); }',
      '.glow { box-shadow: 0 4px 20px var(--c); }',
      '.paint { background: linear-gradient(red, blue); }',
      '.fade { mask-image: linear-gradient(#000, transparent); }',
      '.menu { backdrop-filter: var(--dsw-menu-backdrop-filter); }',
      '.frost { backdrop-filter: blur(6px); }',
    ].join('\n')
    rules.set('sample.css', parseRules(sample))
    expect(effects('sample.css').map(failure => failure.split(':')[0])).toEqual(['.glow', '.paint', '.frost'])
    rules.delete('sample.css')
  })

  it('keeps every client sheet free of gradients, literal blur and glow', () => {
    expect(scan(effects)).toEqual({})
  })
})

describe('AC-10 one signal accent', () => {
  it('keeps the signal red on primary actions, markers, links, carets and critical states', () => {
    expect(scan(strayAccent)).toEqual({})
  })
})

describe('AC-11 theme type', () => {
  it('names only the theme font stacks and keeps the pixel face on display selectors', () => {
    expect(scan(strayFonts, BOOT_SHEETS)).toEqual({})
  })
})

describe('AC-12 stepped ornament', () => {
  it('steps every looping animation, never spins, and stops it under reduced motion', () => {
    expect(scan(motion)).toEqual({})
  })
})

/** Bracketed active labels (0005 AC-13): every item reserves `[` `]`, and only the selected one shows them in the signal red. */
const BRACKETED: [string, string, string][] = [
  ['client/ui-primitives/src/SegmentedControl.module.css', '.tab', ".tab[aria-selected='true']"],
  ['client/ui-primitives/src/SegmentedTabs.module.css', '.tab', ".tab[aria-selected='true']"],
  ['client/ui-primitives/src/Pill.module.css', '.interactive', '.interactive.active'],
]

describe('AC-13 component language', () => {
  it.each(BRACKETED)('%s brackets only the active item, outside the accessible name', (file, item, active) => {
    const sheet = rules.get(file) ?? []
    const find = (selector: string): Map<string, string> =>
      new Map(sheet.find(rule => rule.selectors.includes(selector))?.declarations ?? [])
    expect(find(`${item}::before`).get('content')).toBe("'[' / ''")
    expect(find(`${item}::after`).get('content')).toBe("']' / ''")
    expect(find(`${item}::before`).get('visibility')).toBe('hidden')
    const shown = find(`${active}::before`)
    expect(shown.get('visibility')).toBe('visible')
    expect(shown.get('color')).toBe('var(--dsw-alias-brand-marker)')
  })
})
