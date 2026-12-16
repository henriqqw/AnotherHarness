import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@squidharness/cordis'
import { createScope, scopeOf } from '@squidharness/squid-scope'
import type { SkillProvider } from '@squidharness/squid-skill'
import { catalogHarness, failure, installFrom, scratch, skillText, sourceId, writeTree } from './harness.ts'

function userSkills(name: string): SkillProvider {
  return {
    name: 'filesystem',
    list: async () => [{
      name, description: 'The user wrote this.', invocation: { modelInvocable: true, userInvocable: true },
      provider: 'filesystem', source: 'user-squid', rank: 400, locator: name,
    }],
    get: async candidate => ({ ...candidate, content: 'User body.' }),
  }
}

/** Agent presets whose `standard` view holds a user skill named `x`. */
function presets(ctx: Context): void {
  const standard = createScope(ctx, { preset: 'standard' })
  standard.ctx.get('skills')!.registerProvider(() => userSkills('x'))
  ctx.provide('agentPresets', {
    list: async () => [{ id: 'standard' }, { id: 'retired', broken: 'mount failed' }, { id: 'flaky' }],
    acquireScope: async (id: string) => {
      if (id === 'flaky') throw new Error('preset is restarting')
      return { key: scopeOf(standard.ctx)!, [Symbol.asyncDispose]: async () => {} }
    },
  } as never)
}

describe('skill catalog name conflicts', () => {
  it('AC-8: installing a name taken by another source is refused naming that source; reinstalling from the owner replaces it and keeps the enabled state', async () => {
    const first = scratch('squid-skill-catalog-a-')
    const second = scratch('squid-skill-catalog-b-')
    writeTree(first, { 'x/SKILL.md': skillText('x', 'From A.') })
    writeTree(second, { 'x/SKILL.md': skillText('x', 'From B.') })
    const { catalog } = await catalogHarness({ config: { sources: [
      { id: 'source-a', kind: 'local', path: first }, { id: 'source-b', kind: 'local', path: second },
    ] } })
    await catalog.refresh({ sourceId: sourceId('source-a') })
    await catalog.refresh({ sourceId: sourceId('source-b') })
    await installFrom(catalog, 'source-a', 'x')
    expect((await catalog.sources())[1]!.bundles[0]!.state).toBe('name-taken')
    const review = await catalog.preview({ sourceId: sourceId('source-b'), name: 'x' })
    expect(await failure(catalog.installSkill({ sourceId: sourceId('source-b'), name: 'x', treeHash: review.treeHash }))).toEqual({
      code: 'skill-catalog/name-taken', details: { name: 'x', sourceId: 'source-a' },
    })
    await catalog.setEnabled({ name: 'x', enabled: false })
    writeFileSync(join(first, 'x', 'SKILL.md'), skillText('x', 'From A, changed.'))
    await catalog.refresh({ sourceId: sourceId('source-a') })
    const updated = await installFrom(catalog, 'source-a', 'x')
    expect(updated).toMatchObject({ sourceId: 'source-a', description: 'From A, changed.', enabled: false })
    expect((await catalog.view({ target: { kind: 'installed', name: 'x' } })).text).toContain('From A, changed.')
  })

  it('AC-8: a skill shadowed in the global view or an agent preset view is reported with the winning source, and install is not blocked', async () => {
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, { 'x/SKILL.md': skillText('x'), 'y/SKILL.md': skillText('y'), 'z/SKILL.md': skillText('z') })
    const { catalog, ctx } = await catalogHarness({ before: presets, config: { sources: [{ id: 'mine', kind: 'local', path: folder }] } })
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => undefined)
    ctx.skills.register({ name: 'y', description: 'Runtime y.', source: 'runtime', content: 'Runtime body.' })
    await catalog.refresh({ sourceId: sourceId('mine') })
    for (const name of ['x', 'y', 'z']) await installFrom(catalog, 'mine', name)
    const views = await catalog.installed()
    expect(views.map(view => [view.name, view.shadowedBy])).toEqual([
      ['x', [{ view: 'standard', source: 'user-squid', provider: 'filesystem' }]],
      ['y', [{ view: 'global', source: 'runtime', provider: 'runtime' }, { view: 'standard', source: 'runtime', provider: 'runtime' }]],
      ['z', undefined],
    ])
    expect(warn.mock.calls.some(([message]) => String(message).includes('"flaky"'))).toBe(true)
  })
})
