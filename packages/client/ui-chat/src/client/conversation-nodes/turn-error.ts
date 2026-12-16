import type { Context } from '@squidharness/cordis'
import type {
  ConversationContextReader, ConversationMatch, ConversationNodeContext, ConversationNodeDefinition, TurnErrorNode,
} from '@squidharness/squid-client-ui-conversation/client'
import { chatNode } from './common.ts'
import { displayFailure, limitResetAt } from './event-projection.ts'

declare module '../contract/chat-nodes.ts' {
  interface ChatNodeDataMap {
    /** Terminal turn failure recorded on the turn's end reason. */
    'turn-error': TurnErrorNode
  }
}

interface TurnErrorState {
  readonly turn: number
  /** Provider route of the request header in force when the turn ended. */
  readonly provider?: string
  readonly failure?: {
    readonly seq: number
    readonly time: number
    readonly message: string
    readonly code?: string
    readonly resetAt?: number
  }
}

function lastStep(context: ConversationNodeContext<TurnErrorState>): number {
  const location = context.start?.location ?? context.matches[0]?.location
  if (location?.kind !== 'turn' && location?.kind !== 'step') return 0
  return location.turn.steps.at(-1)?.step ?? 0
}

function failureFrom(match: ConversationMatch): TurnErrorState['failure'] | undefined {
  if (match.event.type !== 'turn/end') return undefined
  const reason = match.event.data.reason
  const failure = reason.kind === 'error' ? reason.error
    : reason.kind === 'aborted' && reason.reason.kind === 'hook'
      && reason.reason.reason === 'deepseek-account/signed-out'
      ? { message: 'Stopped because you signed out of DeepSeek.', code: 'ACCOUNT_SIGNED_OUT' } : undefined
  if (failure === undefined) return undefined
  const display = displayFailure(failure)
  const resetAt = reason.kind === 'error' ? limitResetAt(match.event.time, reason.error) : undefined
  return {
    seq: match.event.seq,
    time: match.event.time,
    message: display.message,
    ...(display.code === undefined ? {} : { code: display.code }),
    ...(resetAt === undefined ? {} : { resetAt }),
  }
}

/** The provider route of the latest request header before the turn ended, as the request-prompt Context recorded it. */
function headerProvider(reader: ConversationContextReader): string | undefined {
  const event = reader.previous('request-prompt')?.matches[0]?.event
  if (event?.type !== 'request/header') return undefined
  const provider = event.data.header.config.provider
  return provider.length > 0 ? provider : undefined
}

/**
 * Terminal turn failure Definition. The Context starts at the failing
 * `turn/end`, so its start reads the request header then in force: the
 * nearest `request-prompt` Context before it names the provider the turn's
 * last request went to. Retries run inside the failing turn, so the turn's
 * `llm/retry` history never suppresses this terminal row; the model-retry
 * node renders that history separately.
 */
export const turnErrorDefinition: ConversationNodeDefinition<TurnErrorState> = {
  kind: 'turn-error',
  target: 'chat',
  match: (event) => {
    if (event.type === 'turn/end' && (event.data.reason.kind === 'error'
      || (event.data.reason.kind === 'aborted' && event.data.reason.reason.kind === 'hook'
        && event.data.reason.reason.reason === 'deepseek-account/signed-out'))) {
      return { id: String(event.data.turn), role: 'start' }
    }
    return null
  },
  start: (_context, match, reader) => {
    if (match.event.type !== 'turn/end') throw new Error('turn-error start requires turn/end')
    const provider = headerProvider(reader)
    const failure = failureFrom(match)
    return {
      turn: match.event.data.turn,
      ...provider === undefined ? {} : { provider },
      ...failure === undefined ? {} : { failure },
    }
  },
  update: context => context.state,
  buildViewNode: (context) => {
    const state = context.state
    if (state?.failure === undefined) return null
    const failure = state.failure
    const node: TurnErrorNode = {
      kind: 'turn-error',
      seq: failure.seq,
      time: failure.time,
      turn: state.turn,
      step: lastStep(context),
      message: failure.message,
      ...failure.code === undefined ? {} : { code: failure.code },
      ...failure.resetAt === undefined ? {} : { resetAt: failure.resetAt },
      ...state.provider === undefined ? {} : { provider: state.provider },
    }
    return chatNode(context, 'turn-error', node.seq, node)
  },
}

/**
 * Register the terminal Turn-error business contribution.
 * @param ctx - owning UI Conversation context.
 */
export function registerTurnErrorConversationNode(ctx: Context): void {
  ctx.uiConversation.events.register(turnErrorDefinition)
}
