// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SPINNER_FRAMES, StateDot } from '@squidharness/squid-client-ui-primitives'
import type { StateDotState } from '@squidharness/squid-client-ui-primitives'

afterEach(cleanup)

describe('StateDot', () => {
  it.each(['done', 'warning', 'ongoing', 'error', 'idle'] as const)('renders state %s as data-state', (state) => {
    const { container } = render(<StateDot state={state} />)
    const dot = container.firstElementChild as HTMLElement
    expect(dot.dataset['state']).toBe(state)
    expect(dot.getAttribute('aria-hidden')).toBe('true')
  })

  it.each([['done', '•'], ['warning', '!'], ['error', '×'], ['idle', '◷']] as const)('AC-13 paints solid state %s as the %s glyph outside its text', (state, glyph) => {
    const { container } = render(<StateDot state={state} />)
    const dot = container.firstElementChild as HTMLElement
    expect(dot.dataset['glyph']).toBe(glyph)
    expect(dot.textContent).toBe('')
  })

  it('solid states are spans; ongoing is a braille spinner glyph', () => {
    const { container, rerender } = render(<StateDot state="done" />)
    expect(container.firstElementChild?.tagName).toBe('SPAN')
    rerender(<StateDot state="ongoing" />)
    const spinner = container.firstElementChild as HTMLElement
    expect(spinner.tagName).toBe('SPAN')
    expect(container.querySelector('svg')).toBeNull()
    expect(SPINNER_FRAMES).toContain(spinner.dataset['frame'])
    expect(spinner.textContent).toBe('')
  })

  it('sizes via the size prop in both shapes', () => {
    const { container, rerender } = render(<StateDot state="done" size={12} />)
    const dot = container.firstElementChild as HTMLElement
    expect(dot.style.width).toBe('12px')
    expect(dot.style.height).toBe('12px')
    rerender(<StateDot state="ongoing" size={12} />)
    const spinner = container.firstElementChild as HTMLElement
    expect(spinner.style.width).toBe('12px')
    expect(spinner.style.height).toBe('12px')
    expect(spinner.style.fontSize).toBe('12px')
  })

  it('defaults solid dots to 10px and the ongoing loader to 14px', () => {
    const { container, rerender } = render(<StateDot state="done" />)
    const dot = container.firstElementChild as HTMLElement
    expect(dot.style.width).toBe('10px')
    expect(dot.style.height).toBe('10px')
    rerender(<StateDot state="ongoing" />)
    const spinner = container.firstElementChild as HTMLElement
    expect(spinner.style.width).toBe('14px')
    expect(spinner.style.height).toBe('14px')
  })

  it('rejects unknown states at the type level', () => {
    const bad = (state: StateDotState) => state
    // @ts-expect-error 'paused' is not one of the five states
    expect(bad('paused')).toBe('paused')
  })
})

it('renders completed steps with a check and pending steps without one', () => {
  const { container, rerender } = render(<StateDot state="done" appearance="step" size={16} />)
  expect(container.querySelector('[data-state="done"] svg')).toBeTruthy()
  rerender(<StateDot state="idle" appearance="step" size={16} />)
  expect(container.querySelector('[data-state="idle"] svg')).toBeNull()
  expect(container.firstElementChild?.className).toContain('step')
  expect((container.firstElementChild as HTMLElement).dataset['glyph']).toBeUndefined()
})

describe('StateDot ongoing phase', () => {
  it('keeps every spinner on the same frame because they read one absolute tick', () => {
    const { container } = render(<><StateDot state="ongoing" /><StateDot state="ongoing" /></>)
    const [first, second] = [...container.querySelectorAll('[data-state="ongoing"]')]
    expect((first as HTMLElement).dataset['frame']).toBe((second as HTMLElement).dataset['frame'])
  })
})
