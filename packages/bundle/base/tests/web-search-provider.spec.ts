/**
 * Spec web/0001: which provider serves `ctx.web.search()` when the Loader mounts the base bundle's
 * shipped search rows under a given environment and profile patch.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as yaml from 'js-yaml'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@squidharness/cordis'
import Loader from '@squidharness/cordis-plugin-loader'
import type { EntryOptions } from '@squidharness/cordis-plugin-loader'
import { applyEntryPatches, entryListSchema } from '@squidharness/cordis-plugin-include'
import type { PatchOptions } from '@squidharness/cordis-plugin-include'
import * as Web from '@squidharness/squid-web'
import { WebError } from '@squidharness/squid-web'
import * as WebSearchDeepSeek from '@squidharness/squid-web-search-deepseek'
import { DeepSeekSearchProvider } from '@squidharness/squid-web-search-deepseek'
import * as WebSearchSearXNG from '@squidharness/squid-web-search-searxng'
import { SearXNGSearchProvider } from '@squidharness/squid-web-search-searxng'

/** The rows that decide search selection, mounted from the real modules under their shipped ids. */
const MODULES: Readonly<Record<string, unknown>> = {
  'web': Web,
  'web-search-deepseek': WebSearchDeepSeek,
  'web-search-searxng': WebSearchSearXNG,
}

/** Every variable the rows or providers read; a case that does not set one runs with it unset. */
const ENV_NAMES = ['SQUID_WEB_SEARCH_PROVIDER', 'SEARXNG_BASE_URL', 'DEEPSEEK_SEARCH_BASE_URL'] as const
type Env = Partial<Record<typeof ENV_NAMES[number], string>>

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

function shippedSearchRows(): EntryOptions[] {
  const file = fileURLToPath(new URL('../cordis.patch.yml', import.meta.url))
  const patches = yaml.load(readFileSync(file, 'utf8'), { schema: entryListSchema }) as PatchOptions[]
  return patches.flatMap(patch => patch.insert ?? []).filter(row => row.id in MODULES)
}

/**
 * Mount the shipped search rows through the Loader and run one search.
 * @param env - variables to set for this launch.
 * @param patches - profile patch rows applied over the shipped rows.
 * @returns the id of the provider that served the search (for SearXNG followed by the base URL it
 * queries), or the `WebError` code it failed with.
 */
async function servingProvider(env: Env, patches: PatchOptions[]): Promise<string> {
  for (const name of ENV_NAMES) vi.stubEnv(name, env[name])
  // Selection is under test: each provider answers with its own id instead of reaching the network.
  vi.spyOn(DeepSeekSearchProvider.prototype, 'search').mockResolvedValue({ content: 'deepseek-official', sources: [], truncated: false })
  vi.spyOn(SearXNGSearchProvider.prototype, 'search').mockImplementation(function (this: SearXNGSearchProvider) {
    return Promise.resolve({ content: `searxng ${this['options'].baseURL}`, sources: [], truncated: false })
  })
  const rows = applyEntryPatches(shippedSearchRows(), patches, (message) => { throw new Error(message) })
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.baseUrl = 'file:///'
  await ctx.plugin(Loader).await()
  for (const [id, module] of Object.entries(MODULES)) ctx.loader.builtins[id] = module
  await ctx.loader.root.update(rows.map(row => ({ ...row, name: `cordis:${row.id}` })))
  await ctx.loader.await()
  try {
    return (await ctx.web.search({ query: 'q' })).content!
  } catch (error) {
    if (error instanceof WebError) return error.code
    throw error
  }
}

const SEARXNG_URL = 'http://127.0.0.1:18888'
const SEARXNG_DEFAULT_URL = 'http://127.0.0.1:8888'
const PIN_SEARXNG: PatchOptions = { id: 'web', config: { searchProvider: 'searxng', fetchProvider: 'http' } }
const ENABLE_SEARXNG: PatchOptions = { id: 'web-search-searxng', disabled: false }

it.each<{ ac: string; label: string; env: Env; patches: PatchOptions[]; serves: string }>([
  { ac: 'AC-1', label: 'nothing set', env: {}, patches: [], serves: 'deepseek-official' },
  { ac: 'AC-1', label: 'only SEARXNG_BASE_URL', env: { SEARXNG_BASE_URL: SEARXNG_URL }, patches: [], serves: 'deepseek-official' },
  {
    ac: 'AC-2', label: 'SQUID_WEB_SEARCH_PROVIDER=searxng',
    env: { SQUID_WEB_SEARCH_PROVIDER: 'searxng' }, patches: [], serves: `searxng ${SEARXNG_DEFAULT_URL}`,
  },
  {
    ac: 'AC-2', label: 'SQUID_WEB_SEARCH_PROVIDER=searxng and SEARXNG_BASE_URL',
    env: { SQUID_WEB_SEARCH_PROVIDER: 'searxng', SEARXNG_BASE_URL: SEARXNG_URL }, patches: [], serves: `searxng ${SEARXNG_URL}`,
  },
  { ac: 'AC-3', label: 'an unmounted provider id', env: { SQUID_WEB_SEARCH_PROVIDER: 'exa' }, patches: [], serves: 'WEB_PROVIDER_CONFIGURED_MISSING' },
  { ac: 'AC-4', label: 'an empty SQUID_WEB_SEARCH_PROVIDER', env: { SQUID_WEB_SEARCH_PROVIDER: '' }, patches: [], serves: 'deepseek-official' },
  {
    ac: 'AC-5', label: 'a patch pinning searxng over SQUID_WEB_SEARCH_PROVIDER=deepseek-official',
    env: { SQUID_WEB_SEARCH_PROVIDER: 'deepseek-official' }, patches: [PIN_SEARXNG, ENABLE_SEARXNG], serves: `searxng ${SEARXNG_DEFAULT_URL}`,
  },
  {
    ac: 'AC-6', label: 'SQUID_WEB_SEARCH_PROVIDER=searxng and an empty SEARXNG_BASE_URL',
    env: { SQUID_WEB_SEARCH_PROVIDER: 'searxng', SEARXNG_BASE_URL: '' }, patches: [], serves: `searxng ${SEARXNG_DEFAULT_URL}`,
  },
])('$ac: base bundle web search with $label resolves to $serves', async ({ env, patches, serves }) => {
  expect(await servingProvider(env, patches)).toBe(serves)
})
