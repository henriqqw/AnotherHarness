// @vitest-environment jsdom
/** "Open provider settings" on a chat failure row (client/0004 AC-5). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TurnErrorNode } from '@anotherharness/ah-client-ui-conversation/client'
import { OpenProviderAction, PROVIDER_FAILURE_CODES } from '../src/client/OpenProviderAction.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = (key: keyof typeof en): string => en[key]
const node = (code: string | undefined, provider: string | undefined): TurnErrorNode => ({
  kind: 'turn-error', seq: 1, time: 0, turn: 1, step: 0, message: 'failed',
  ...code === undefined ? {} : { code },
  ...provider === undefined ? {} : { provider },
})

describe('OpenProviderAction', () => {
  it.each([...PROVIDER_FAILURE_CODES])('AC-5 opens the failing provider\'s card on %s', (code) => {
    const openProvider = vi.fn()
    render(<OpenProviderAction node={node(code, 'openai')} openProvider={openProvider} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: en.openProviderSettings }))
    expect(openProvider).toHaveBeenCalledWith('openai')
  })

  it('AC-5 offers nothing for another failure, a failure without a provider, or before injection', () => {
    const openProvider = vi.fn()
    const cases = [
      <OpenProviderAction key="a" node={node('CONTEXT_OVERFLOW', 'openai')} openProvider={openProvider} t={t} />,
      <OpenProviderAction key="b" node={node('AUTH', undefined)} openProvider={openProvider} t={t} />,
      <OpenProviderAction key="c" node={node(undefined, 'openai')} openProvider={openProvider} t={t} />,
      <OpenProviderAction key="d" openProvider={openProvider} t={t} />,
      <OpenProviderAction key="e" node={node('AUTH', 'openai')} t={t} />,
      <OpenProviderAction key="f" node={node('AUTH', 'openai')} openProvider={openProvider} />,
    ]
    const { container } = render(<>{cases}</>)
    expect(container.textContent).toBe('')
  })
})
