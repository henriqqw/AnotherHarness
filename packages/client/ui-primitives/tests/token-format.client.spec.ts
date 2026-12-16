import { describe, expect, it } from 'vitest'
import {
  compactTokenCount, formatCacheHitPercent, tokenDigitGroups, tokensPerSecondText,
} from '@squidharness/squid-client-ui-primitives'

describe('compactTokenCount', () => {
  it('keeps counts under a thousand as exact units', () => {
    expect(compactTokenCount(0)).toEqual({ unit: 'units', value: '0' })
    expect(compactTokenCount(517)).toEqual({ unit: 'units', value: '517' })
  })

  it('scales thousands and millions with one decimal below 100 and whole numbers from 100 up', () => {
    expect(compactTokenCount(12_240)).toEqual({ unit: 'thousands', value: '12.2' })
    expect(compactTokenCount(517_000)).toEqual({ unit: 'thousands', value: '517' })
    expect(compactTokenCount(1_230_000)).toEqual({ unit: 'millions', value: '1.2' })
    expect(compactTokenCount(250_000_000)).toEqual({ unit: 'millions', value: '250' })
  })
})

describe('tokenDigitGroups', () => {
  it('splits a count into three-digit groups, most significant first', () => {
    expect(tokenDigitGroups(7)).toEqual(['7'])
    expect(tokenDigitGroups(1_234_567)).toEqual(['1', '234', '567'])
    expect(tokenDigitGroups(123_456)).toEqual(['123', '456'])
  })
})

describe('tokensPerSecondText', () => {
  it('formats throughput with whole tokens from ten up and one decimal below', () => {
    expect(tokensPerSecondText(34.4)).toBe('34')
    expect(tokensPerSecondText(9.96)).toBe('10')
    expect(tokensPerSecondText(3.14)).toBe('3.1')
    expect(tokensPerSecondText(-1)).toBe('0')
  })
})

describe('formatCacheHitPercent', () => {
  it('AC-6: reads cache reads over the caller denominator and returns null for a zero denominator', () => {
    expect(formatCacheHitPercent(0, 0)).toBeNull()
    expect(formatCacheHitPercent(250, 1_000)).toBe('25')
    expect(formatCacheHitPercent(1_000, 1_000)).toBe('100')
  })

  it('omits a redundant decimal zero in one-decimal percentages', () => {
    expect(formatCacheHitPercent(1, 2, 1)).toBe('50')
    expect(formatCacheHitPercent(1, 3, 1)).toBe('33.3')
  })

  it('never rounds a partial hit up to 100', () => {
    expect(formatCacheHitPercent(9_995, 10_000)).toBe('99.95')
    expect(formatCacheHitPercent(19_999, 20_000)).toBe('99.995')
    expect(formatCacheHitPercent(39_999, 40_000, 1)).toBe('99.998')
  })
})
