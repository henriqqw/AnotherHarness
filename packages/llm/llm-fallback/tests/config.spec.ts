import { describe, expect, it } from 'vitest'
import { Context } from '@anotherharness/cordis'
import z from '@anotherharness/schemastery'
import SessionProjectionRegistry from '@anotherharness/ah-session-projection'
import SessionStore from '@anotherharness/ah-session'
import * as fallback from '../src/index.ts'

describe('Config', () => {
  it('AC-9 applies the documented defaults', () => {
    const config = fallback.Config({})
    expect({
      chain: config.chain.get(),
      codes: config.codes.get(),
      defaultCooldownMs: config.defaultCooldownMs.get(),
      maxCooldownMs: config.maxCooldownMs.get(),
      returnToPrimary: config.returnToPrimary.get(),
      allowTextOnlyWithImages: config.allowTextOnlyWithImages.get(),
    }).toEqual({
      chain: [],
      codes: ['RATE_LIMIT', 'QUOTA', 'ACCOUNT_QUOTA'],
      defaultCooldownMs: 300_000,
      maxCooldownMs: 86_400_000,
      returnToPrimary: true,
      allowTextOnlyWithImages: false,
    })
  })

  it.each<[string, fallback.ConfigInput, RegExp]>([
    ['a duplicate route', { chain: [{ provider: 'p', model: 'm' }, { provider: 'p', model: 'm', reasoningEffort: 'high' }] }, /\$\.chain repeats route p\/m/],
    ['an empty provider', { chain: [{ provider: '', model: 'm' }] }, /chain/],
    ['an empty model', { chain: [{ provider: 'p', model: '' }] }, /chain/],
    ['empty codes', { codes: [] }, /codes/],
    ['a repeated code', { codes: ['QUOTA', 'QUOTA'] }, /\$\.codes must not repeat a code/],
    ['a zero duration', { defaultCooldownMs: 0 }, /defaultCooldownMs/],
    ['a negative maximum', { maxCooldownMs: -1 }, /maxCooldownMs/],
  ])('AC-9 refuses %s before persistence, naming the field', (_label, input, message) => {
    expect(() => fallback.Config(input)).toThrow(message)
  })

  it('AC-11 validates the same way after the settings wire round trip the browser form uses', () => {
    // The browser rebuilds the schema from its JSON envelope; transform callbacks arrive as source text.
    const wire: typeof fallback.Config = new z(JSON.parse(JSON.stringify(fallback.Config.toJSON())) as z)
    const chain = [{ provider: 'p', model: 'm' }, { provider: 'f', model: 'm', reasoningEffort: 'high' }]
    expect(() => wire({ chain, codes: ['QUOTA'] })).not.toThrow()
    expect(() => wire({ chain: [...chain, { provider: 'p', model: 'm' }] })).toThrow(/\$\.chain repeats route p\/m/)
    expect(() => wire({ codes: ['QUOTA', 'QUOTA'] })).toThrow(/\$\.codes must not repeat a code/)
  })

  it('AC-9 fails loading when defaultCooldownMs exceeds maxCooldownMs', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    const config = fallback.Config({ defaultCooldownMs: 10, maxCooldownMs: 5 })

    expect(() => { fallback.apply(ctx, config) }).toThrow(/defaultCooldownMs must not exceed maxCooldownMs/)
    await ctx.fiber.dispose()
  })
})
