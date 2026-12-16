import type { Context } from '@anotherharness/cordis'
import type {
  ConversationMatch, ConversationNodeContext, ConversationNodeDefinition, TurnErrorNode,
} from '@anotherharness/ah-client-ui-conversation/client'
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
  readonly failure: {
    readonly seq: number
    readonly time: number
    readonly message: string
    readonly code?: string
    readonly resetAt?: number
  }
  /** Provider route of the last request header logged before the failure. */
  readonly provider?: string
}

/** The route one `request/header` names. */
interface RequestRouteState {
  readonly provider: string
}

/** Kind of the state-only Definition that remembers each request header's route. */
const REQUEST_ROUTE = 'request-route'

/**
 * State-only request-route Definition: one Context per `request/header`, so a
 * later failure reads the route its turn last requested through the reader.
 */
export const requestRouteDefinition: ConversationNodeDefinition<RequestRouteState> = {
  kind: REQUEST_ROUTE,
  match: event => event.type === 'request/header' ? { id: String(event.seq), role: 'start' } : null,
  start: (_context, match) => {
    if (match.event.type !== 'request/header') throw new Error('request-route start requires request/header')
    return { provider: match.event.data.header.config.provider }
  },
  update: context => context.state,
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


/**
 * Terminal turn failure Definition. Retries run inside the failing turn, so the
 * turn's `llm/retry` history never suppresses this terminal row; the model-retry
 * node renders that history separately.
 */
export const turnErrorDefinition: ConversationNodeDefinition<TurnErrorState> = {
  kind: 'turn-error',
  target: 'chat',
  // The failing turn/end starts the Context, so its reader sees the request
  // headers logged before it.
  match: (event) => {
    if (event.type === 'turn/end' && (event.data.reason.kind === 'error'
      || (event.data.reason.kind === 'aborted' && event.data.reason.reason.kind === 'hook'
        && event.data.reason.reason.reason === 'deepseek-account/signed-out'))) {
      return { id: String(event.data.turn), role: 'start' }
    }
    return null
  },
  start: (_context, match, reader) => {
    const failure = failureFrom(match)
    if (match.event.type !== 'turn/end' || failure === undefined) {
      throw new Error('turn-error start requires a failed turn/end')
    }
    const provider = reader.previous<RequestRouteState>(REQUEST_ROUTE)?.state.provider
    return {
      turn: match.event.data.turn,
      failure,
      ...provider === undefined ? {} : { provider },
    }
  },
  update: context => context.state,
  buildViewNode: (context) => {
    const state = context.state
    if (state === undefined) return null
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
  ctx.uiConversation.events.register(requestRouteDefinition)
  ctx.uiConversation.events.register(turnErrorDefinition)
}
