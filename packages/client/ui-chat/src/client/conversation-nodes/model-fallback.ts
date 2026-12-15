import type { Context } from '@anotherharness/cordis'
import type {
  ConversationMatch, ConversationNodeDefinition,
} from '@anotherharness/ah-client-ui-conversation/client'
import type { LlmFallbackEventData } from '@anotherharness/ah-llm-fallback/types'
import type { ModelFallbackChatData, ModelFallbackEvent } from '../contract/chat-nodes.ts'
import { chatNode } from './common.ts'

declare module '../contract/chat-nodes.ts' {
  interface ChatNodeDataMap {
    /** One fallback episode's decisions within one step. */
    'model-fallback': ModelFallbackChatData
  }
}

/** Accumulated fallback decisions of one episode within one step. */
export interface ModelFallbackState {
  readonly events: readonly ModelFallbackEvent[]
}

function fallbackEvent(match: ConversationMatch): ModelFallbackEvent | undefined {
  if (match.event.type !== 'llm/fallback') return undefined
  return { seq: match.event.seq, time: match.event.time, ...match.event.data }
}

/**
 * The row key joins the episode with its step, so the decisions of one step
 * share a row while a restore at a later turn gets its own.
 */
function rowId(data: LlmFallbackEventData): string | null {
  const fallbackId: unknown = data.fallbackId
  const turn: unknown = data.turn
  const step: unknown = data.step
  if (typeof fallbackId !== 'string' || fallbackId === '') return null
  if (typeof turn !== 'number' || typeof step !== 'number') return null
  return `${fallbackId}:${turn}:${step}`
}

/** Producer-correlated model fallback Definition. */
export const modelFallbackDefinition: ConversationNodeDefinition<ModelFallbackState> = {
  kind: 'model-fallback',
  target: 'chat',
  match: (event) => {
    if (event.type !== 'llm/fallback') return null
    const id = rowId(event.data)
    // Every event may open the row: a history window can begin mid-step, and
    // the assembler treats a later start of a started Context as an update.
    return id === null ? null : { id, role: 'start' }
  },
  start: (_context, match) => {
    const event = fallbackEvent(match)
    if (event === undefined) throw new Error('model-fallback start requires an llm/fallback event')
    return { events: [event] }
  },
  update: (context, match) => {
    const event = fallbackEvent(match)
    return event === undefined ? context.state : { events: [...context.state.events, event] }
  },
  buildViewNode: (context) => {
    const events = context.state?.events ?? []
    const current = events.at(-1)
    if (current === undefined) return null
    const data: ModelFallbackChatData = { events, current }
    return chatNode(context, 'model-fallback', events[0]?.seq ?? current.seq, data)
  },
}

/**
 * Register the correlated model-fallback business contribution.
 * @param ctx - owning UI Conversation context.
 */
export function registerModelFallbackConversationNode(ctx: Context): void {
  ctx.uiConversation.events.register(modelFallbackDefinition)
}
