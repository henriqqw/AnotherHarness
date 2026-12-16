// @vitest-environment jsdom
/** A failed turn the provider's own settings can repair offers to open them (spec client/0004 AC-5). */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { OpenProviderAction } from '../src/client/OpenProviderAction.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

type Props = ComponentProps<typeof OpenProviderAction>

function renderAction(node: Partial<Props['node']>, openProvider = vi.fn()) {
  const props = {
    node: { kind: 'turn-error', seq: 4, time: 0, turn: 1, step: 0, message: 'refused', ...node },
    openProvider,
    t: (key: keyof typeof en) => en[key],
  } as Props
  render(<OpenProviderAction {...props} />)
  return openProvider
}

describe('Open provider settings (spec client/0004 AC-5)', () => {
  it.each(['AUTH', 'MISSING_CREDENTIAL', 'RATE_LIMIT', 'QUOTA', 'ACCOUNT_QUOTA'])('AC-5 opens the failing provider on %s', (code) => {
    const open = renderAction({ code, provider: 'openai' })
    fireEvent.click(screen.getByRole('button', { name: en.openProviderSettings }))
    expect(open).toHaveBeenCalledExactlyOnceWith('openai')
  })

  it('AC-5 stays away from failures the provider settings cannot repair, or with no provider named', () => {
    renderAction({ code: 'NETWORK', provider: 'openai' })
    renderAction({ code: 'AUTH' })
    renderAction({ provider: 'openai' })
    expect(screen.queryByRole('button', { name: en.openProviderSettings })).toBeNull()
  })

  it('AC-5 renders nothing before the plugin injects its navigation', () => {
    render(<OpenProviderAction {...{ node: { kind: 'turn-error', seq: 1, time: 0, turn: 1, step: 0, message: '', code: 'AUTH', provider: 'p' } } as Props} />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
