/**
 * "Open provider settings" on a failed turn: shown for an `AUTH`,
 * `MISSING_CREDENTIAL`, `RATE_LIMIT`, `QUOTA`, or `ACCOUNT_QUOTA` failure whose
 * request header named a provider, it opens Settings on Models at that
 * provider's card.
 */

import type { ReactNode } from 'react'
import { Button } from '@squidharness/squid-client-ui-primitives'
import type { InjectFace, PropsRuntime } from '@squidharness/squid-client-ui-slots'
// Type-only: pulls the turn-error-actions slot.
import type {} from '@squidharness/squid-client-ui-chat/client'
import type { en } from './locales.ts'

/** Failure codes a provider's own settings can repair. */
const PROVIDER_CODES: ReadonlySet<string> = new Set(['AUTH', 'MISSING_CREDENTIAL', 'RATE_LIMIT', 'QUOTA', 'ACCOUNT_QUOTA'])

/** The navigation and copy supplied by the plugin. */
export interface OpenProviderActionInjected {
  /**
   * Open Settings on Models at one provider's card.
   * @param provider - the provider route that failed.
   */
  openProvider(provider: string): void
  /** Section copy. */
  t: (key: keyof typeof en) => string
}

type Props = PropsRuntime<'conversation.chat.turn-error-actions'> & Partial<InjectFace<OpenProviderActionInjected>>

/**
 * Render the action for a failure the provider's settings can repair.
 * @param props - the failure row and the injected navigation.
 * @returns the button, or null for any other failure.
 */
export function OpenProviderAction({ node, openProvider, t }: Props): ReactNode {
  const provider = node.provider
  if (provider === undefined || node.code === undefined || !PROVIDER_CODES.has(node.code)) return null
  if (openProvider === undefined || t === undefined) return null
  return (
    <Button size="sm" variant="outline" onClick={() => { openProvider(provider) }}>
      {t('openProviderSettings')}
    </Button>
  )
}
