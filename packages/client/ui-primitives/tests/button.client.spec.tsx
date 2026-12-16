// @vitest-environment jsdom
/** Button geometry and the shared control height (spec client/0004 AC-11). */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { Button } from '../src/index.ts'

afterEach(cleanup)

// jsdom serves module URLs over http, so stylesheets resolve from the repository root the suite runs in.
const sheet = (name: string): string => readFileSync(resolve('packages/client/ui-primitives/src', name), 'utf8')

/** Declarations of one rule, by exact selector. */
function rule(css: string, selector: string): string {
  const match = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)
  if (match === null) throw new Error(`no rule ${selector}`)
  return match[1]!
}

describe('Button', () => {
  it('AC-11 paints a disabled primary button neutral gray at full opacity', () => {
    const css = sheet('Button.module.css')
    const disabled = rule(css, '.primary:disabled')
    expect(disabled).toContain('background: var(--dsw-alias-button-primary-disabled-fill)')
    expect(disabled).toContain('color: var(--dsw-alias-button-primary-disabled-label)')
    expect(disabled).toContain('opacity: 1')
    render(<Button variant="primary" disabled>Save</Button>)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true)
  })

  it('AC-11 gives buttons, inputs, and segmented controls the one control height', () => {
    expect(rule(sheet('Button.module.css'), '.md')).toContain('height: var(--dsw-control-height)')
    expect(rule(sheet('Input.module.css'), '.wrap')).toMatch(/box-sizing: border-box;[\s\S]*height: var\(--dsw-control-height\)/)
    // The segmented track pads its tabs by 3px and a 0.5px hairline on each side.
    expect(rule(sheet('SegmentedControl.module.css'), '.control')).toContain('padding: 3px')
    expect(rule(sheet('SegmentedControl.module.css'), '.control')).toContain('border: 0.5px solid')
    expect(rule(sheet('SegmentedControl.module.css'), '.tab')).toContain('height: calc(var(--dsw-control-height) - 7px)')
  })
})
