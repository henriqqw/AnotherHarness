import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import * as yaml from 'js-yaml'
import { Context } from '@squidharness/cordis'
import Loader from '@squidharness/cordis-plugin-loader'
import Include, { entryListSchema } from '@squidharness/cordis-plugin-include'
import AgentRegistry, { installModelSelection } from '@squidharness/squid-agent'
import type { ModelSelectionRef } from '@squidharness/squid-agent'
import AgentLoop from '@squidharness/squid-agent-loop'
import LlmRuntime from '@squidharness/squid-llm'
import SessionStore, { SessionId } from '@squidharness/squid-session'
import SessionProjectionRegistry from '@squidharness/squid-session-projection'
import SystemPrompt from '@squidharness/squid-system-prompt'
import ToolRuntime from '@squidharness/squid-tools'
import * as fallback from '../src/index.ts'
import { comboEvents, fallbackEvents, rateLimit, ScriptedAdapter, text, turn } from './harness.ts'

/** Routes a later prepended assemble listener observed, as session-reference records them. */
const observedRoutes: { provider: string | undefined; model: string | undefined }[] = []

/** Stand-in for session-reference, which the web-app patch mounts after the base row of llm-fallback. */
const routeObserver = {
  name: 'route-observer',
  apply(ctx: Context): void {
    ctx.on('system-prompt/assemble', async (_assembly, assembleContext, next) => {
      const assembly = await next()
      if (assembleContext.agent !== undefined) {
        observedRoutes.push({ provider: assembly.variables.provider, model: assembly.variables.model })
      }
      return assembly
    }, { prepend: true })
  },
}

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
  observedRoutes.length = 0
})

async function shippedRow(): Promise<Record<string, unknown>> {
  const patch = yaml.load(
    await readFile(new URL('../../../bundle/base/cordis.patch.yml', import.meta.url), 'utf8'),
    { schema: entryListSchema },
  ) as { insert?: Record<string, unknown>[] }[]
  const row = patch.flatMap(entry => entry.insert ?? []).find(entry => entry.id === 'llm-fallback')
  if (row === undefined) throw new Error('the base patch must ship an llm-fallback row')
  return row
}

async function load(lines: readonly string[]): Promise<Context> {
  root = await mkdtemp(join(tmpdir(), 'squid-llm-fallback-loader-'))
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [...lines, ''].join('\n'))
  const ctx = context = new Context()
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@squidharness/squid-llm', LlmRuntime],
    ['@squidharness/squid-session', SessionStore],
    ['@squidharness/squid-session-projection', SessionProjectionRegistry],
    ['@squidharness/squid-system-prompt', SystemPrompt],
    ['@squidharness/squid-tools', ToolRuntime],
    ['@squidharness/squid-agent', AgentRegistry],
    ['@squidharness/squid-llm-fallback', fallback],
    ['@squidharness/squid-agent-loop', AgentLoop],
    ['route-observer', routeObserver],
  ])
  ctx.loader.internal = {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  } as never
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  return ctx
}

describe('llm-fallback Loader composition', () => {
  it('mounts the shipped base row inert', async () => {
    const row = await shippedRow()
    const ctx = await load([
      '- name: \'@squidharness/squid-llm\'',
      '- name: \'@squidharness/squid-session\'',
      '- name: \'@squidharness/squid-session-projection\'',
      '- name: \'@squidharness/squid-system-prompt\'',
      '- name: \'@squidharness/squid-tools\'',
      '- name: \'@squidharness/squid-agent\'',
      `- id: ${String(row.id)}`,
      `  name: '${String(row.name)}'`,
      '- name: \'@squidharness/squid-agent-loop\'',
      '  config: { agents: [] }',
    ])
    const adapter = new ScriptedAdapter([rateLimit()])
    ctx.llm.registerAdapter(['p', 'f'], adapter)
    const agent = await ctx.agentLoop.create(SessionId('loader-inert'), { provider: 'p', model: 'm' })
    await turn(agent, 'go')

    expect(adapter.requests).toHaveLength(1)
    expect(fallbackEvents(agent)).toEqual([])
  })

  it('runs its prepended listeners outside model selection installed on a later agent', async () => {
    const ctx = await load([
      '- name: \'@squidharness/squid-llm\'',
      '- name: \'@squidharness/squid-session\'',
      '- name: \'@squidharness/squid-session-projection\'',
      '- name: \'@squidharness/squid-system-prompt\'',
      '- name: \'@squidharness/squid-tools\'',
      '- name: \'@squidharness/squid-agent\'',
      '- id: llm-fallback',
      '  name: \'@squidharness/squid-llm-fallback\'',
      '  config:',
      '    chain: [{ provider: f, model: fm }]',
      '- name: \'@squidharness/squid-agent-loop\'',
      '  config: { agents: [] }',
    ])
    ctx.systemPrompt.section({ name: 'route', order: 0, text: 'route={{provider}}/{{model}}' })
    const adapter = new ScriptedAdapter([rateLimit(), text('from f'), text('still f')])
    ctx.llm.registerAdapter(['p', 'f'], adapter)
    const agent = await ctx.agentLoop.create(SessionId('loader-order'), { provider: 'p', model: 'm' })
    const selection: ModelSelectionRef = {
      get current() {
        const logged = agent.session.requestHeader()?.config
        return logged === undefined ? { provider: 'p', model: 'm' } : { provider: logged.provider, model: logged.model }
      },
      assembled: undefined,
    }
    installModelSelection(agent.ctx, selection)
    await turn(agent, 'go')
    await turn(agent, 'again')

    expect(adapter.requests.map(request => request.provider)).toEqual(['p', 'f', 'f'])
    expect(adapter.requests[2]?.system).toContain('route=f/fm')
  })

  it('gives a later prepended observer such as session-reference a route that resolves to a combo entry', async () => {
    const ctx = await load([
      '- name: \'@squidharness/squid-llm\'',
      '- name: \'@squidharness/squid-session\'',
      '- name: \'@squidharness/squid-session-projection\'',
      '- name: \'@squidharness/squid-system-prompt\'',
      '- name: \'@squidharness/squid-tools\'',
      '- name: \'@squidharness/squid-agent\'',
      '- id: llm-fallback',
      '  name: \'@squidharness/squid-llm-fallback\'',
      '  config:',
      '    combos: [{ id: work, name: Work, entries: [{ provider: p, model: a }, { provider: f, model: b }] }]',
      '- name: route-observer',
      '- name: \'@squidharness/squid-agent-loop\'',
      '  config: { agents: [] }',
    ])
    const adapter = new ScriptedAdapter([text('on a')])
    adapter.models.set('p/a', { context: { contextWindow: 32_000 } })
    ctx.llm.registerAdapter(['p', 'f'], adapter)
    const agent = await ctx.agentLoop.create(SessionId('loader-combo'), { provider: 'p', model: 'm' })
    installModelSelection(agent.ctx, { current: { provider: 'combo', model: 'work' }, assembled: undefined })
    await turn(agent, 'go')

    expect(adapter.requests.map(request => `${request.provider}/${request.model}`)).toEqual(['p/a'])
    expect(comboEvents(agent).map(event => event.phase)).toEqual(['routed'])
    // The Loader runs the earlier prepended listener outermost, so the observer
    // reads the selected combo; resolving it yields the first resolvable entry's capacity.
    expect(observedRoutes.at(-1)).toEqual({ provider: 'combo', model: 'work' })
    await expect(ctx.llm.resolveModelInfo('combo', 'work')).resolves.toMatchObject({ context: { contextWindow: 32_000 } })
  })
})
