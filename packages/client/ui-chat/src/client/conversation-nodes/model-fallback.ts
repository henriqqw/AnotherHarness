import type { Context } from '@anotherharness/cordis'
import type {
  ConversationMatch, ConversationNodeDefinition,
} from '@anotherharness/ah-client-ui-conversation/client'
import type { ModelFallbackChatData, ModelRouteEvent } from '../contract/chat-nodes.ts'
import { chatNode } from './common.ts'

declare module '../contract/chat-nodes.ts' {
  interface ChatNodeDataMap {
    /** One fallback episode's or combo's decisions within one step. */
    'model-fallback': ModelFallbackChatData
  }
}

/** Accumulated fallback or combo decisions of one row within one step. */
export interface ModelFallbackState {
  readonly events: readonly ModelRouteEvent[]
}

function fallbackEvent(match: ConversationMatch): ModelRouteEvent | undefined {
  if (match.event.type !== 'llm/fallback' && match.event.type !== 'llm/combo') return undefined
  return { seq: match.event.seq, time: match.event.time, ...match.event.data }
}

/**
 * The row key joins the episode, or the combo, with its step, so the
 * decisions of one step share a row while a later step gets its own.
 */
function rowId(prefix: string, owner: unknown, turn: unknown, step: unknown): string | null {
  if (typeof owner !== 'string' || owner === '') return null
  if (typeof turn !== 'number' || typeof step !== 'number') return null
  return `${prefix}${owner}:${turn}:${step}`
}

/** A first routing after a selection explains nothing the user did not choose. */
function shown(event: ModelRouteEvent): boolean {
  return !('comboId' in event) || event.phase !== 'routed' || event.from !== undefined
}

/** Producer-correlated model fallback Definition. */
export const modelFallbackDefinition: ConversationNodeDefinition<ModelFallbackState> = {
  kind: 'model-fallback',
  target: 'chat',
  match: (event) => {
    let id: string | null
    if (event.type === 'llm/fallback') id = rowId('', event.data.fallbackId, event.data.turn, event.data.step)
    else if (event.type === 'llm/combo') id = rowId('combo:', event.data.comboId, event.data.turn, event.data.step)
    else return null
    // Every event may open the row: a history window can begin mid-step, and
    // the assembler treats a later start of a started Context as an update.
    return id === null ? null : { id, role: 'start' }
  },
  start: (_context, match) => {
    const event = fallbackEvent(match)
    if (event === undefined) throw new Error('model-fallback start requires an llm/fallback or llm/combo event')
    return { events: [event] }
  },
  update: (context, match) => {
    const event = fallbackEvent(match)
    return event === undefined ? context.state : { events: [...context.state.events, event] }
  },
  buildViewNode: (context) => {
    const events = (context.state?.events ?? []).filter(shown)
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
