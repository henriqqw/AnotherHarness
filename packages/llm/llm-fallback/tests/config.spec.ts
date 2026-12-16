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

  const entry = (provider: string, model: string): fallback.FallbackChainEntry => ({ provider, model })
  const combo = (id: string, name: string, ...entries: fallback.FallbackChainEntry[]): fallback.ModelCombo => ({ id, name, entries })

  it('AC-3 accepts combos, including one without entries, and defaults to none', () => {
    expect(fallback.Config({}).combos.get()).toEqual([])
    const combos = [combo('work', 'Work', entry('p', 'a'), { provider: 'f', model: 'b', reasoningEffort: 'high' }), combo('draft-2', 'Draft')]
    expect(fallback.Config({ combos }).combos.get()).toEqual(combos)
    expect(fallback.Config({ combos: [{ id: 'nil', name: 'Nil' } as fallback.ModelCombo] }).combos.get())
      .toEqual([{ id: 'nil', name: 'Nil', entries: [] }])
  })

  it.each<[string, fallback.ConfigInput, RegExp]>([
    ['a malformed id', { combos: [combo('Bad Id', 'Bad')] }, /\$\.combos "Bad Id": id must match/],
    ['an id with a leading dash', { combos: [combo('-work', 'Work')] }, /\$\.combos "-work": id must match/],
    ['an id over 64 characters', { combos: [combo('a'.repeat(65), 'Long')] }, /id must match/],
    ['a duplicate id', { combos: [combo('work', 'Work'), combo('work', 'Other')] }, /\$\.combos work: id repeats another combo/],
    ['a blank name', { combos: [combo('work', '   ')] }, /\$\.combos work: name must not be empty/],
    ['a repeated entry', { combos: [combo('work', 'Work', entry('p', 'a'), entry('p', 'a'))] }, /\$\.combos work: entries repeat route p\/a/],
    ['an entry naming a combo', { combos: [combo('work', 'Work', entry('combo', 'other'))] }, /\$\.combos work: entries must not name provider combo/],
    ['an entry with an empty model', { combos: [combo('work', 'Work', entry('p', ''))] }, /combos/],
    ['a chain entry naming a combo', { chain: [entry('combo', 'work')] }, /\$\.chain entry combo\/work names provider combo/],
  ])('AC-3 refuses %s at load and as a live edit, naming the combo and field', (_label, input, message) => {
    expect(() => fallback.Config(input)).toThrow(message)
  })

  it('AC-3 applies the combo rules after the settings wire round trip the browser form uses', () => {
    const wire: typeof fallback.Config = new z(JSON.parse(JSON.stringify(fallback.Config.toJSON())) as z)
    expect(() => wire({ combos: [combo('work', 'Work', entry('p', 'a'), entry('f', 'b')), combo('draft', 'Draft')] })).not.toThrow()
    expect(() => wire({ combos: [combo('Work', 'Work')] })).toThrow(/id must match/)
    expect(() => wire({ combos: [combo('work', 'Work'), combo('work', 'Work')] })).toThrow(/id repeats another combo/)
    expect(() => wire({ combos: [combo('work', '')] })).toThrow(/name must not be empty/)
    expect(() => wire({ combos: [combo('work', 'Work', entry('p', 'a'), entry('p', 'a'))] })).toThrow(/entries repeat route p\/a/)
    expect(() => wire({ combos: [combo('work', 'Work', entry('combo', 'x'))] })).toThrow(/entries must not name provider combo/)
    expect(() => wire({ chain: [entry('combo', 'work')] })).toThrow(/names provider combo/)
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
