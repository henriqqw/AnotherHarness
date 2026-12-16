/** Plugin display metadata declarations (spec client/0004 AC-19): the Settings category beside the title. */
import { describe, expectTypeOf, it } from 'vitest'
import type { SquidManifest, PluginCategory, PluginLocalizedMeta } from '../src/index.ts'

describe('plugin category declarations', () => {
  it('AC-19 names the seven categories a package may declare', () => {
    expectTypeOf<PluginCategory>()
      .toEqualTypeOf<'models' | 'tools' | 'context' | 'sessions' | 'agents' | 'interface' | 'integrations'>()
  })

  it('AC-19 reads the category from package.json squid.category into the plugin display metadata', () => {
    expectTypeOf<SquidManifest['category']>().toEqualTypeOf<PluginCategory | undefined>()
    expectTypeOf<PluginLocalizedMeta['category']>().toEqualTypeOf<PluginCategory | undefined>()
  })
})
