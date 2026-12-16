/**
 * Review comments reach the model only through the Session log (spec
 * session/0003 AC-2, AC-3): the composed review becomes one `user/message`,
 * and the model request carries exactly that logged message, whether it opens
 * a turn or steers a running one.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@squidharness/cordis'
import LlmRuntime, { createUserMessage, LlmAdapter, ToolCallId } from '@squidharness/squid-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk, UserMessage } from '@squidharness/squid-llm'
import SessionStore, { SessionId } from '@squidharness/squid-session'
import SystemPrompt from '@squidharness/squid-system-prompt'
import ToolRuntime, { defineContentToolFixture } from '@squidharness/squid-tools'
import AgentRegistry, { type Agent } from '@squidharness/squid-agent'
import AgentLoop from '@squidharness/squid-agent-loop'
import SessionProjectionRegistry from '@squidharness/squid-session-projection'
import { composeReviewMessage, reviewDeliveryMode, type ReviewComment } from '../src/review-message.ts'

/** Streams one scripted response per request and records every request. */
class ScriptedAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  constructor(private readonly script: StreamChunk[][]) {
    super()
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const chunks = this.script.shift()
    if (chunks === undefined) throw new Error('script exhausted')
    for (const chunk of chunks) yield await Promise.resolve(chunk)
  }
}

function textResponse(text: string): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage: { inputTokens: 10, outputTokens: 2 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

function toolCallResponse(name: string): StreamChunk[] {
  const id = ToolCallId('call-1')
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: '{}' },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: '{}' } },
    { type: 'usage', usage: { inputTokens: 10, outputTokens: 2 } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

const comments: ReviewComment[] = [
  { id: 'c1', path: 'src/app/main.ts', side: 'new', start: 2, end: 3, seq: 5, revision: 'abcd0123', quote: ['B', 'c'], text: 'rename this' },
  { id: 'c2', path: 'notes.txt', side: 'old', start: 7, end: 7, seq: 5, revision: 'abcd0123', quote: ['old'], text: 'keep it' },
]

let ctx: Context | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
})

async function harness(adapter: ScriptedAdapter): Promise<Context> {
  ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, { personaPrefix: 'base' })
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.llm.registerAdapter(['mock'], adapter)
  return ctx
}

function idle(context: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => {
    const dispose = context.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') {
        dispose()
        resolve()
      }
    })
  })
}

/** Submit the review the way the Host's prompt admission does for the chosen mode. */
function submitReview(agent: Agent, running: boolean): string {
  const text = composeReviewMessage(comments)
  const message = createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
  if (reviewDeliveryMode(running) === 'steer') agent.steer(message)
  else agent.followup(message)
  return text
}

function loggedUserMessages(agent: Agent): UserMessage[] {
  return agent.session.snapshotEvents().flatMap(event => event.type === 'user/message' ? [event.data] : [])
}

function lastUserMessage(request: GenerateOptions): unknown {
  return request.messages.filter(message => message.role === 'user').at(-1)
}

describe('review comments in the Session log', () => {
  it('AC-2: appends one user message with every anchor, and the model sees exactly that logged message', async () => {
    const adapter = new ScriptedAdapter([textResponse('fixed')])
    const context = await harness(adapter)
    const agent = await context.agentLoop.create(SessionId('review-idle'), { provider: 'mock', model: 'mock' })
    const done = idle(context, agent)
    const text = submitReview(agent, false)
    await done
    const logged = loggedUserMessages(agent)
    expect(logged).toHaveLength(1)
    expect(logged[0]?.content).toEqual([{ type: 'text', text }])
    expect(text).toContain('src/app/main.ts:L2-L3 (after)')
    expect(text).toContain('notes.txt:L7 (before)')
    expect(adapter.requests).toHaveLength(1)
    expect(lastUserMessage(adapter.requests[0]!)).toEqual(logged[0])
  })

  it('AC-3: during a running turn the review steers the next step instead of starting a turn', async () => {
    let release: () => void = () => {}
    const adapter = new ScriptedAdapter([toolCallResponse('wait'), textResponse('fixed')])
    const context = await harness(adapter)
    let started: () => void = () => {}
    const toolStarted = new Promise<void>((resolve) => { started = resolve })
    context.tools.register(defineContentToolFixture({
      name: 'wait',
      description: 'waits for the test',
      parameters: {},
      async execute() {
        started()
        await new Promise<void>((resolve) => { release = resolve })
        return [{ type: 'text', text: 'waited' }]
      },
    }))
    const agent = await context.agentLoop.create(SessionId('review-running'), { provider: 'mock', model: 'mock' })
    const done = idle(context, agent)
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'edit main.ts' }], source: { kind: 'user' } }))
    await toolStarted
    const text = submitReview(agent, true)
    release()
    await done
    const events = agent.session.snapshotEvents()
    expect(events.filter(event => event.type === 'turn/start')).toHaveLength(1)
    const logged = loggedUserMessages(agent)
    expect(logged.map(message => message.content)).toEqual([[{ type: 'text', text: 'edit main.ts' }], [{ type: 'text', text }]])
    expect(adapter.requests).toHaveLength(2)
    expect(lastUserMessage(adapter.requests[1]!)).toEqual(logged[1])
  })
})
