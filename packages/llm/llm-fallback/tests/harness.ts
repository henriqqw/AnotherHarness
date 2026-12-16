import { Context } from '@squidharness/cordis'
import type { Fiber } from '@squidharness/cordis'
import LlmRuntime, { createUserMessage, LlmAdapter, LlmError, ReasoningEffortId, resolveRetryPolicy } from '@squidharness/squid-llm'
import type {
  GenerateOptions,
  LlmModelInfo,
  LlmModelReasoningInfo,
  LlmResolvedModelInfo,
  ResolvedRetryPolicy,
  RetryPolicyConfig,
  StreamChunk,
} from '@squidharness/squid-llm'
import SessionStore, { SessionId } from '@squidharness/squid-session'
import type { SessionEvent } from '@squidharness/squid-session'
import SessionProjectionRegistry from '@squidharness/squid-session-projection'
import SystemPrompt from '@squidharness/squid-system-prompt'
import ToolRuntime from '@squidharness/squid-tools'
import AgentRegistry, { installModelSelection } from '@squidharness/squid-agent'
import type { Agent, ModelSelection, ModelSelectionRef } from '@squidharness/squid-agent'
import AgentLoop from '@squidharness/squid-agent-loop'
import * as retry from '@squidharness/squid-llm-retry'
import * as fallback from '../src/index.ts'
import type { LlmComboEventData, LlmFallbackEventData } from '../src/types.ts'

/** One scripted response: a thrown failure or a stream. */
export type ScriptEntry = Error | readonly StreamChunk[]

/** The route and effort one request was sent with. */
export interface SentRequest {
  provider: string
  model: string
  reasoningEffort?: string
  system: string | undefined
}

/** Scripted multi-provider adapter whose model metadata the test controls. */
export class ScriptedAdapter extends LlmAdapter {
  readonly requests: SentRequest[] = []
  readonly models = new Map<string, Partial<LlmResolvedModelInfo>>()
  /** Advertised models per provider. */
  readonly listed = new Map<string, LlmModelInfo[]>()
  policies: Record<string, ResolvedRetryPolicy | undefined> = {}
  /** Runs before each exact-model lookup. */
  onResolve: ((provider: string, model: string) => void) | undefined

  constructor(private readonly entries: ScriptEntry[]) {
    super()
  }

  override providerRetryPolicy(provider: string): ResolvedRetryPolicy | undefined {
    return this.policies[provider]
  }

  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve(this.listed.get(provider) ?? [])
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    this.onResolve?.(provider, model)
    return Promise.resolve({ provider, id: model, name: model, ...this.models.get(`${provider}/${model}`) })
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const system = options.messages.find(message => message.role === 'system')
    this.requests.push({
      provider: options.provider,
      model: options.model,
      ...options.reasoningEffort === undefined ? {} : { reasoningEffort: options.reasoningEffort },
      system: system?.content.map(block => block.type === 'text' ? block.text : '').join(''),
    })
    const entry = this.entries.shift()
    if (entry === undefined) throw new Error('fallback test script exhausted')
    if (entry instanceof Error) throw entry
    yield* entry
  }
}

/**
 * A complete text response.
 * @param text - the assistant text.
 * @returns the stream chunks.
 */
export function text(text: string): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

/**
 * Reasoning metadata offering the given efforts.
 * @param ids - effort ids from least to greatest.
 * @returns the metadata.
 */
export function efforts(...ids: string[]): LlmModelReasoningInfo {
  return { efforts: ids.map(id => ({ id: ReasoningEffortId(id), name: id })) }
}

/**
 * A provider rate limit.
 * @param retryAfterMs - provider-requested delay, when any.
 * @returns the adapter error.
 */
export function rateLimit(retryAfterMs?: number): LlmError {
  return new LlmError('slow down', 'RATE_LIMIT', {
    status: 429,
    ...retryAfterMs === undefined ? {} : { providerRetryAfterMs: retryAfterMs },
  })
}

/**
 * A provider quota failure.
 * @returns the adapter error.
 */
export function quota(): LlmError {
  return new LlmError('quota exhausted', 'QUOTA', { status: 429 })
}

/** Options of one harness. */
export interface HarnessOptions {
  /** Raw fallback Config. */
  config?: fallback.ConfigInput
  /** Retry policy per provider; mounts llm-retry when given. */
  retry?: Record<string, RetryPolicyConfig>
  /** Fixed clock. */
  now?: () => number
  /** Runs after the core services mount and before the plugins. */
  before?: (ctx: Context) => void | Promise<void>
}

/** A mounted runtime with the fallback plugin. */
export interface Harness {
  ctx: Context
  adapter: ScriptedAdapter
  config: fallback.Config
  fiber: Fiber
  dispose: () => Promise<void>
}

/** Providers the scripted adapter serves. */
export const PROVIDERS = ['p', 'f', 'g'] as const

/**
 * Mount the agent runtime, the fallback plugin, and optionally llm-retry.
 * @param entries - scripted responses in request order.
 * @param options - Config, retry policies, and clock.
 * @returns the harness.
 */
export async function harness(entries: ScriptEntry[], options: HarnessOptions = {}): Promise<Harness> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(AgentRegistry)
  await options.before?.(ctx)
  const adapter = new ScriptedAdapter(entries)
  if (options.retry !== undefined) {
    adapter.policies = Object.fromEntries(Object.entries(options.retry).map(([provider, policy]) => [
      provider,
      resolveRetryPolicy(policy, `fallback test provider "${provider}" retryPolicy`),
    ]))
    await ctx.plugin(Object.assign((inner: Context) => {
      retry.apply(inner, {}, { random: () => 0.5 })
    }, { inject: retry.inject }))
  }
  const config = fallback.Config(options.config ?? {})
  const fiber = await ctx.plugin(Object.assign((inner: Context) => {
    fallback.apply(inner, config, options.now === undefined ? {} : { now: options.now })
  }, { inject: fallback.inject }))
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.llm.registerAdapter([...PROVIDERS], adapter)
  return {
    ctx,
    adapter,
    config,
    fiber,
    dispose: async () => {
      await fiber.dispose()
      await ctx.fiber.dispose()
    },
  }
}

/**
 * Create an agent on route `p/m` and run one turn.
 * @param h - the harness.
 * @param id - Session id.
 * @returns the agent after its first turn.
 */
export async function agentOnPrimary(h: Harness, id: string): Promise<Agent> {
  const agent = await h.ctx.agentLoop.create(SessionId(id), { provider: 'p', model: 'm' })
  await turn(agent, 'go')
  return agent
}

/**
 * Run one user turn to idle.
 * @param agent - the agent.
 * @param message - user text.
 */
export async function turn(agent: Agent, message: string): Promise<void> {
  agent.followup(createUserMessage({ content: [{ type: 'text', text: message }], source: { kind: 'user' } }))
  await agent.whenIdle()
}

/**
 * The Session's `llm/fallback` payloads in log order.
 * @param agent - the agent.
 * @returns the payloads.
 */
export function fallbackEvents(agent: Agent): LlmFallbackEventData[] {
  return events(agent).flatMap(event => event.type === 'llm/fallback' ? [event.data] : [])
}

/**
 * The Session's `llm/combo` payloads in log order.
 * @param agent - the agent.
 * @returns the payloads.
 */
export function comboEvents(agent: Agent): LlmComboEventData[] {
  return events(agent).flatMap(event => event.type === 'llm/combo' ? [event.data] : [])
}

/**
 * Install the Session-local selection the way the session controller does:
 * a pending pick wins, otherwise the last logged request header.
 * @param agent - the agent.
 * @returns the select command.
 */
export function controllerSelection(agent: Agent): (selection: ModelSelection) => void {
  let picked: ModelSelection | undefined
  const ref: ModelSelectionRef = {
    get current(): ModelSelection | undefined {
      if (picked !== undefined) return picked
      const logged = agent.session.requestHeader()?.config
      return logged === undefined ? undefined : { provider: logged.provider, model: logged.model }
    },
    set current(next: ModelSelection | undefined) {
      picked = next
    },
    assembled: undefined,
  }
  installModelSelection(agent.ctx, ref)
  return (selection) => {
    // `model/selection` is declared by the session controller, outside this package's dependencies.
    Reflect.apply(agent.session.append.bind(agent.session), undefined, ['model/selection', selection])
    picked = selection
  }
}

/**
 * The Session's events.
 * @param agent - the agent.
 * @returns every event in log order.
 */
export function events(agent: Agent): readonly SessionEvent[] {
  return agent.session.snapshotEvents()
}

/**
 * The event types in log order, without the noisy stream bookkeeping.
 * @param agent - the agent.
 * @returns the types.
 */
export function eventTypes(agent: Agent): string[] {
  return events(agent).map(event => event.type)
}
