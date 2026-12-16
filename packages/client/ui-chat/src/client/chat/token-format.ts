import { compactTokenCount, tokenDigitGroups } from '@squidharness/squid-client-ui-primitives'
import type { ChatViewSlotProps } from '../contract/slots.ts'

/**
 * Compact token count: 517 / 12.2K / 517K / 1.2M.
 * @param value - non-negative token count.
 * @param t - Chat locale seat.
 * @returns locale-owned compact display string.
 */
export function formatTokens(value: number, t: ChatViewSlotProps['t']): string {
  const count = compactTokenCount(value)
  if (count.unit === 'units') return count.value
  return t(count.unit === 'thousands' ? 'number.thousand' : 'number.million', { value: count.value })
}

/**
 * Exact integer token count with locale-owned digit grouping.
 * @param value - non-negative safe integer token count.
 * @param t - Chat locale seat.
 * @returns an unrounded display string.
 */
export function formatExactTokens(value: number, t: ChatViewSlotProps['t']): string {
  return tokenDigitGroups(value).join(t('number.groupSeparator'))
}
