/**
 * "Open provider settings" on a chat failure row: an `AUTH`,
 * `MISSING_CREDENTIAL`, `RATE_LIMIT`, `QUOTA`, or `ACCOUNT_QUOTA` failure
 * whose turn names the provider that served it opens Settings on Models at
 * that provider's card.
 */

import type { ReactNode } from 'react'
import { Button } from '@anotherharness/ah-client-ui-primitives'
import type { TurnErrorNode } from '@anotherharness/ah-client-ui-conversation/client'
import type { ModelsKey } from './locales.ts'

/** Failure codes a provider's settings can address. */
export const PROVIDER_FAILURE_CODES: ReadonlySet<string> = new Set([
  'AUTH', 'MISSING_CREDENTIAL', 'RATE_LIMIT', 'QUOTA', 'ACCOUNT_QUOTA',
])

/** Props of {@link OpenProviderAction}: the row's node and the injected opener. */
export interface OpenProviderActionProps {
  /** The failure row's node. */
  node?: TurnErrorNode | undefined
  /** Open Settings on Models at one provider's card. */
  openProvider?: ((provider: string) => void) | undefined
  /** Models page copy. */
  t?: ((key: ModelsKey) => string) | undefined
}

/**
 * Render the action for a failure the provider's settings can address.
 * @param props - the node, the opener, and copy.
 * @returns the button, or null for any other failure or a failure without a provider.
 */
export function OpenProviderAction({ node, openProvider, t }: OpenProviderActionProps): ReactNode {
  if (node === undefined || openProvider === undefined || t === undefined) return null
  const provider = node.provider
  if (provider === undefined || node.code === undefined || !PROVIDER_FAILURE_CODES.has(node.code)) return null
  return <Button size="sm" onClick={() => { openProvider(provider) }}>{t('openProviderSettings')}</Button>
}
