// @vitest-environment jsdom
/** The composer chip names the active fallback and when the primary is tried again. */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import type { ModelCatalog } from '@squidharness/squid-api-session-controller/types'
import type { ComboId, LlmFallbackView } from '@squidharness/squid-llm-fallback/types'
import { FallbackChip } from '../src/client/FallbackChip.tsx'
import { en, zh } from '../src/client/locales.ts'

afterEach(cleanup)

const UNTIL = Date.UTC(2026, 11, 15, 14, 5)
const P = { provider: 'p', model: 'pm' }
const F = { provider: 'f', model: 'fm' }

function fill(template: string, params?: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params?.[name]))
}

function clock(locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(UNTIL)
}

function chip(view: LlmFallbackView | undefined, dictionary: Record<string, string> = en, catalog: ModelCatalog | null = null) {
  const props = {
    useProjection: (key: string) => (key === 'llmFallback' ? view : undefined),
    useCatalog: (select: (value: ModelCatalog | null) => unknown) => select(catalog),
    t: (key: string, params?: Record<string, unknown>) => fill(dictionary[key] ?? key, params),
  } as ComponentProps<typeof FallbackChip>
  return render(<FallbackChip {...props} />)
}

describe('fallback composer chip', () => {
  it('AC-2 names the active fallback and when the primary is tried again', () => {
    chip({ active: F, primary: P, primaryCooldownUntil: UNTIL })
    expect(screen.getByRole('status').textContent).toBe(`Using f/fm · p/pm is tried again after ${clock('en-US')}`)
  })

  it('AC-2 uses the locale copy and clock', () => {
    chip({ active: F, primary: P, primaryCooldownUntil: UNTIL }, zh)
    expect(screen.getByRole('status').textContent).toBe(`正在使用 f/fm · p/pm 将在 ${clock('zh-CN')} 后重试`)
  })

  it('AC-2 names the replacement without a known cooldown end', () => {
    chip({ active: F, primary: P })
    expect(screen.getByRole('status').textContent).toBe('Using f/fm in place of p/pm')
  })

  it.each([undefined, {}, { active: F }, { primary: P }] as (LlmFallbackView | undefined)[])(
    'AC-2 renders nothing without an active fallback (%j)',
    (view) => {
      const { container } = chip(view)
      expect(container.textContent).toBe('')
    },
  )

  const WORK = 'work' as ComboId
  const CATALOG: ModelCatalog = {
    default: P,
    routableProviders: ['combo'],
    groups: [{ id: 'combo', name: 'Combos', models: [{ id: 'work', name: 'Work', description: 'pm → fm' }] }],
    failures: [],
  }
  const LATER = Date.now() + 3_600_000

  it('AC-14 names the combo, its serving entry, and a future return time', () => {
    chip({ combo: { id: WORK, route: F, returnAt: LATER } }, en, CATALOG)
    expect(screen.getByRole('status').textContent).toBe(
      `Work · using f/fm · an earlier model is tried again after ${new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(LATER)}`,
    )
  })

  it('AC-14 drops a past return time and falls back to the combo id outside the catalog', () => {
    chip({ combo: { id: WORK, route: F, returnAt: 1 } }, zh)
    expect(screen.getByRole('status').textContent).toBe('work · 正在使用 f/fm')
    cleanup()
    chip({ combo: { id: WORK, route: P } }, en, CATALOG)
    expect(screen.getByRole('status').textContent).toBe('Work · using p/pm')
  })

  it('AC-14 renders nothing for a combo before its first routing', () => {
    const { container } = chip({ combo: { id: WORK } }, en, CATALOG)
    expect(container.textContent).toBe('')
  })
})
