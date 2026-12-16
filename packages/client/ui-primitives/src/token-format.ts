/**
 * Locale-free token-count helpers shared by every surface that shows token
 * usage. Bucketing, digit grouping, and percentage rounding live here so two
 * surfaces showing one count agree; unit words and separators stay in each
 * plugin's own dictionary, per locale-owned copy.
 *
 * @module @squidharness/squid-client-ui-primitives/token-format
 */

/** Magnitude bucket of a compact token count. */
export type CompactCountUnit = 'units' | 'thousands' | 'millions'

/** Compact token count: the scaled number text plus the bucket its dictionary word names. */
export interface CompactCount {
  unit: CompactCountUnit
  value: string
}

function scaledText(candidate: number): string {
  return candidate >= 100 ? String(Math.round(candidate)) : String(Math.round(candidate * 10) / 10)
}

/**
 * Compact token count bucket: 517 / 12.2 thousands / 517 thousands / 1.2 millions.
 * @param value - non-negative token count.
 * @returns the bucket and its scaled number text, which the renderer wraps in its unit word.
 */
export function compactTokenCount(value: number): CompactCount {
  if (value < 1_000) return { unit: 'units', value: String(value) }
  if (value < 1_000_000) return { unit: 'thousands', value: scaledText(value / 1_000) }
  return { unit: 'millions', value: scaledText(value / 1_000_000) }
}

/**
 * Exact integer token count split into three-digit groups, most significant first.
 * @param value - non-negative safe integer token count.
 * @returns digit groups that the renderer joins with its locale's group separator.
 */
export function tokenDigitGroups(value: number): string[] {
  const digits = String(value)
  const groups: string[] = []
  for (let end = digits.length; end > 0; end -= 3) {
    groups.unshift(digits.slice(Math.max(0, end - 3), end))
  }
  return groups
}

/**
 * Decode-throughput figure: whole tokens from ten up, one decimal below.
 * @param tps - tokens per second.
 * @returns display number without unit; negative rates read as 0.
 */
export function tokensPerSecondText(tps: number): string {
  const clamped = Math.max(0, tps)
  return clamped >= 10 ? String(Math.round(clamped)) : String(Math.round(clamped * 10) / 10)
}

/** Round a cache-read ratio to exact percentage units, with positive ties rounded up. */
function roundedPercentUnits(cacheReadTokens: number, denominator: number, decimalPlaces: 0 | 1): number {
  const unitsPerPercent = decimalPlaces === 0 ? 1 : 10
  const scale = unitsPerPercent * 100
  const doubledScale = scale * 2
  const denominatorQuotient = Math.floor(denominator / doubledScale)
  const denominatorRemainder = denominator % doubledScale
  let lower = 0
  let upper = scale
  while (lower < upper) {
    const candidate = Math.floor((lower + upper + 1) / 2)
    const factor = candidate * 2 - 1
    const threshold = factor * denominatorQuotient
      + Math.ceil(factor * denominatorRemainder / doubledScale)
    if (cacheReadTokens >= threshold) lower = candidate
    else upper = candidate - 1
  }
  return lower
}

function displayPercentUnits(units: number, decimalPlaces: 0 | 1): string {
  if (decimalPlaces === 0) return String(units)
  const whole = Math.floor(units / 10)
  const tenths = units % 10
  return tenths === 0 ? String(whole) : `${whole}.${tenths}`
}

/**
 * Display-ready cache-hit share without rounding a partial hit to 100%.
 * @param cacheReadTokens - exact prompt tokens served from cache.
 * @param promptTokens - exact denominator the caller's formula defines.
 * @param decimalPlaces - ordinary-ratio precision; partial hits that would
 * round to 100 automatically use enough additional precision to stay honest.
 * @returns percentage text without the percent sign, or null when the denominator is 0.
 */
export function formatCacheHitPercent(
  cacheReadTokens: number,
  promptTokens: number,
  decimalPlaces: 0 | 1 = 0,
): string | null {
  if (promptTokens === 0) return null
  const missedInputTokens = promptTokens - cacheReadTokens
  if (missedInputTokens === 0) return '100'

  const roundedUnits = roundedPercentUnits(cacheReadTokens, promptTokens, decimalPlaces)
  const fullHitUnits = decimalPlaces === 0 ? 100 : 1_000
  if (roundedUnits < fullHitUnits) return displayPercentUnits(roundedUnits, decimalPlaces)

  let distinguishingPlaces = 1
  let scaledDoubleGap = missedInputTokens * 200
  const denominatorTens = Math.floor(promptTokens / 10)
  while (scaledDoubleGap <= denominatorTens) {
    scaledDoubleGap *= 10
    distinguishingPlaces += 1
  }
  const denominatorOnes = promptTokens % 10
  let roundedLoss = 5
  for (let loss = 1; loss < 5; loss += 1) {
    const factor = loss * 2 + 1
    const threshold = factor * denominatorTens + Math.floor(factor * denominatorOnes / 10)
    if (scaledDoubleGap <= threshold) {
      roundedLoss = loss
      break
    }
  }
  return `99.${'9'.repeat(distinguishingPlaces - 1)}${10 - roundedLoss}`
}
