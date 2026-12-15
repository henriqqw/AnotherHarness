import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import * as yaml from 'js-yaml'
import { Context } from '@anotherharness/cordis'
import Loader from '@anotherharness/cordis-plugin-loader'
import Include, { entryListSchema } from '@anotherharness/cordis-plugin-include'
import AgentRegistry, { installModelSelection } from '@anotherharness/ah-agent'
import type { ModelSelectionRef } from '@anotherharness/ah-agent'
import AgentLoop from '@anotherharness/ah-agent-loop'
import LlmRuntime from '@anotherharness/ah-llm'
import SessionStore, { SessionId } from '@anotherharness/ah-session'
import SessionProjectionRegistry from '@anotherharness/ah-session-projection'
import SystemPrompt from '@anotherharness/ah-system-prompt'
import ToolRuntime from '@anotherharness/ah-tools'
import * as fallback from '../src/index.ts'
import { fallbackEvents, rateLimit, ScriptedAdapter, text, turn } from './harness.ts'

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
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
  root = await mkdtemp(join(tmpdir(), 'ah-llm-fallback-loader-'))
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [...lines, ''].join('\n'))
  const ctx = context = new Context()
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@anotherharness/ah-llm', LlmRuntime],
    ['@anotherharness/ah-session', SessionStore],
    ['@anotherharness/ah-session-projection', SessionProjectionRegistry],
    ['@anotherharness/ah-system-prompt', SystemPrompt],
    ['@anotherharness/ah-tools', ToolRuntime],
    ['@anotherharness/ah-agent', AgentRegistry],
    ['@anotherharness/ah-llm-fallback', fallback],
    ['@anotherharness/ah-agent-loop', AgentLoop],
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
      '- name: \'@anotherharness/ah-llm\'',
      '- name: \'@anotherharness/ah-session\'',
      '- name: \'@anotherharness/ah-session-projection\'',
      '- name: \'@anotherharness/ah-system-prompt\'',
      '- name: \'@anotherharness/ah-tools\'',
      '- name: \'@anotherharness/ah-agent\'',
      `- id: ${String(row.id)}`,
      `  name: '${String(row.name)}'`,
      '- name: \'@anotherharness/ah-agent-loop\'',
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
      '- name: \'@anotherharness/ah-llm\'',
      '- name: \'@anotherharness/ah-session\'',
      '- name: \'@anotherharness/ah-session-projection\'',
      '- name: \'@anotherharness/ah-system-prompt\'',
      '- name: \'@anotherharness/ah-tools\'',
      '- name: \'@anotherharness/ah-agent\'',
      '- id: llm-fallback',
      '  name: \'@anotherharness/ah-llm-fallback\'',
      '  config:',
      '    chain: [{ provider: f, model: fm }]',
      '- name: \'@anotherharness/ah-agent-loop\'',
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
})
