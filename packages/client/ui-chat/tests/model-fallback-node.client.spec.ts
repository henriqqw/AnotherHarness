// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import type { SessionEventLikeEntry } from '@squidharness/squid-api-session-controller/client'
import {
  ConversationNodeAssembler,
  type ConversationNodeContext,
  type ConversationNodeDefinition,
  type ConversationViewDefinition,
} from '@squidharness/squid-client-ui-conversation/client'
import type { ChatSnapshot } from '@squidharness/squid-client-ui-chat/client'
import type { LlmFallbackEventData } from '@squidharness/squid-llm-fallback/types'
import { ModelFallbackNodeView } from '../src/client/chat/ModelFallbackNodeView.tsx'
import type { ChatNode, ModelFallbackChatData } from '../src/client/contract/chat-nodes.ts'
import { chatViewDefinition } from '../src/client/conversation-nodes/chat-snapshot-builder.ts'
import { unknownFallbackDefinition } from '../src/client/conversation-nodes/fallback.ts'
import { modelFallbackDefinition, type ModelFallbackState } from '../src/client/conversation-nodes/model-fallback.ts'
import { en, zh } from '../src/client/locale.ts'

const COOLDOWN_UNTIL = Date.UTC(2026, 11, 15, 14, 5)
const P = { provider: 'p', model: 'pm' }
const F = { provider: 'f', model: 'fm' }
const G = { provider: 'g', model: 'gm' }

class Definitions {
  entries(): readonly ConversationNodeDefinition[] {
    return [modelFallbackDefinition]
  }

  fallbackEntry(): ConversationNodeDefinition {
    return unknownFallbackDefinition
  }
}

class Views {
  entries(): readonly ConversationViewDefinition[] {
    return [chatViewDefinition]
  }
}

function at(seq: number, type: string, data: unknown): SessionEventLikeEntry {
  return {
    type: 'event',
    event: { seq, time: 1_700_000_000_000 + seq, type, data } as never,
  }
}

/** Overrides for one event; `undefined` removes a field the default carries. */
type Overrides = { [Key in keyof LlmFallbackEventData]?: LlmFallbackEventData[Key] | undefined }

function fallback(seq: number, data: Overrides): SessionEventLikeEntry {
  return at(seq, 'llm/fallback', {
    fallbackId: 'fb-1',
    phase: 'switched',
    turn: 1,
    step: 1,
    from: P,
    to: F,
    primary: P,
    failure: { code: 'RATE_LIMIT', message: 'slow down' },
    cooldownUntil: COOLDOWN_UNTIL,
    skipped: [],
    ...data,
  })
}

const SWITCH_STEP: readonly SessionEventLikeEntry[] = [
  at(1, 'turn/start', { turn: 1 }),
  at(2, 'step/start', { turn: 1, step: 1 }),
  fallback(3, { skipped: [{ route: G, reason: 'cooling' }] }),
]

function rows(entries: readonly SessionEventLikeEntry[], live = false): ModelFallbackChatData[] {
  const assembler = new ConversationNodeAssembler(new Definitions(), new Views())
  assembler.replaceWindow(live ? [] : entries, false)
  assembler.activateTarget('chat')
  if (live) {
    for (const entry of entries) assembler.append(entry)
    assembler.flush()
  }
  const snapshot = assembler.snapshot('chat') as ChatSnapshot
  return [...snapshot.nodes.values()]
    .filter(node => node.kind === 'model-fallback')
    .map(node => node.data as ModelFallbackChatData)
}

function clock(epochMs: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(epochMs)
}

function renderRow(data: ModelFallbackChatData, dictionary: Record<string, string> = en) {
  const node = { kind: 'model-fallback', data } as ChatNode<'model-fallback'>
  const props = { node, t: makeTranslate(dictionary) } as never
  return render(createElement(ModelFallbackNodeView, props))
}

afterEach(() => { cleanup() })

describe('model-fallback conversation node', () => {
  it('AC-2 builds the same switch row live and from history', () => {
    const live = rows(SWITCH_STEP, true)
    const rebuilt = rows(SWITCH_STEP)
    expect(rebuilt).toEqual(live)
    expect(live).toHaveLength(1)
    expect(live[0]?.current).toMatchObject({
      seq: 3, phase: 'switched', from: P, to: F, failure: { code: 'RATE_LIMIT' }, cooldownUntil: COOLDOWN_UNTIL,
    })
  })

  it('AC-2 names P, F, the failure, and the cooldown end in the rendered row', () => {
    const [data] = rows(SWITCH_STEP)
    if (data === undefined) throw new Error('row missing')
    const view = renderRow(data)
    expect(view.getByRole('status').textContent).toBe(
      `Switched from p/pm to f/fm: p/pm hit its rate limit and will be tried again after ${clock(COOLDOWN_UNTIL, 'en-US')}`,
    )
    expect(view.container.querySelector('details')?.open).toBe(false)
    expect(view.getByText('p/pm failed:').parentElement?.textContent).toBe('p/pm failed: RATE_LIMIT · slow down')
    expect(view.getByText('Passed over g/gm:').parentElement?.textContent).toBe('Passed over g/gm: still limited')
  })

  it('AC-2 folds one episode within one step into a row updated to the latest event', () => {
    const data = rows([
      ...SWITCH_STEP,
      fallback(4, { from: F, to: G, failure: { code: 'QUOTA', message: 'empty' } }),
      at(5, 'step/end', { turn: 1, step: 1 }),
      at(6, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
      at(7, 'turn/start', { turn: 2 }),
      fallback(8, { phase: 'restored', turn: 2, from: G, to: P, failure: undefined, cooldownUntil: undefined }),
    ])
    expect(data.map(row => row.events.map(event => event.seq))).toEqual([[3, 4], [8]])
    expect(data[0]?.current.to).toEqual(G)

    const switched = renderRow(data[0] as ModelFallbackChatData, zh)
    expect(switched.getByRole('status').textContent).toBe(
      `已从 f/fm 切换到 g/gm：f/fm 的额度已用尽，将在 ${clock(COOLDOWN_UNTIL, 'zh-CN')} 后重试`,
    )
    expect(switched.getAllByText(/失败：$/)).toHaveLength(2)
    cleanup()

    const restored = renderRow(data[1] as ModelFallbackChatData)
    expect(restored.getByRole('status').textContent).toBe('Returned to p/pm')
    expect(restored.getByText('The primary model was tried again after its cooldown.')).toBeTruthy()
  })

  it('AC-2 renders exhaustion and each pass-over reason', () => {
    const exhausted = rows([fallback(1, {
      phase: 'exhausted',
      to: undefined,
      failure: { code: 'ACCOUNT_QUOTA', message: 'none left' },
      skipped: [
        { route: F, reason: 'unroutable' },
        { route: G, reason: 'context-window' },
        { route: { provider: 'h', model: 'hm' }, reason: 'image-input' },
      ],
    })])[0]
    if (exhausted === undefined) throw new Error('row missing')
    const view = renderRow(exhausted)
    expect(view.getByRole('status').textContent).toBe(
      `No fallback was available: p/pm ran out of quota and will be tried again after ${clock(COOLDOWN_UNTIL, 'en-US')}`,
    )
    expect(view.getByText('provider or model not available')).toBeTruthy()
    expect(view.getByText('context window too small for this conversation')).toBeTruthy()
    expect(view.getByText('cannot read the images in this conversation')).toBeTruthy()
  })

  it('AC-2 words other failures and decisions without a cooldown', () => {
    const cases: [Overrides, string][] = [
      [{ failure: { code: 'OVERLOADED', message: 'busy' } },
        `Switched from p/pm to f/fm: p/pm failed with OVERLOADED and will be tried again after ${clock(COOLDOWN_UNTIL, 'en-US')}`],
      [{ cooldownUntil: undefined }, 'Switched from p/pm to f/fm: p/pm hit its rate limit'],
      [{ cooldownUntil: undefined, failure: { code: 'QUOTA', message: 'q' } }, 'Switched from p/pm to f/fm: p/pm ran out of quota'],
      [{ cooldownUntil: undefined, failure: undefined }, 'Switched from p/pm to f/fm: p/pm failed with '],
    ]
    for (const [data, text] of cases) {
      const row = rows([fallback(1, data)])[0]
      if (row === undefined) throw new Error('row missing')
      const view = renderRow(row)
      expect(view.getByRole('status').textContent).toBe(text)
      cleanup()
    }
  })

  it('AC-2 ignores llm/fallback events without a usable row identity', () => {
    expect(rows([
      fallback(1, { fallbackId: '' as never }),
      fallback(2, { fallbackId: 3 as never }),
      fallback(3, { turn: 'one' as never }),
      fallback(4, { step: undefined }),
      at(5, 'llm/retry', { retryId: 'r' }),
    ])).toEqual([])
  })

  it('AC-2 keeps the row state for foreign updates and refuses a foreign start', () => {
    const foreign = { event: { seq: 9, time: 9, type: 'llm/retry', data: {} } } as never
    const state: ModelFallbackState = { events: [] }
    const context = { state } as ConversationNodeContext & { readonly state: ModelFallbackState }
    expect(modelFallbackDefinition.update(context, foreign)).toBe(state)
    expect(() => modelFallbackDefinition.start(context, foreign, undefined as never)).toThrow('model-fallback start requires')
    expect(modelFallbackDefinition.buildViewNode?.({ ...context, state: undefined })).toBeNull()
  })

  function combo(seq: number, data: Record<string, unknown>): SessionEventLikeEntry {
    return at(seq, 'llm/combo', { comboId: 'work', phase: 'routed', turn: 1, step: 1, to: P, skipped: [], ...data })
  }

  it('AC-14 shows combo switches and returns, live and after a history rebuild, and hides a first routing', () => {
    const entries = [
      at(1, 'turn/start', { turn: 1 }),
      combo(2, {}),
      combo(3, {
        phase: 'switched', from: P, to: F, failure: { code: 'RATE_LIMIT', message: 'slow down' },
        cooldownUntil: COOLDOWN_UNTIL, skipped: [{ route: P, reason: 'cooling' }],
      }),
      combo(4, { turn: 2, from: F, to: P }),
      combo(5, { turn: 3 }),
    ]
    const live = rows(entries, true)
    expect(rows(entries)).toEqual(live)
    expect(live.map(row => row.events.map(event => event.seq))).toEqual([[3], [4]])

    const switched = renderRow(live[0] as ModelFallbackChatData)
    expect(switched.getByRole('status').textContent).toBe(
      `Switched from p/pm to f/fm in combo work: p/pm hit its rate limit and will be tried again after ${clock(COOLDOWN_UNTIL, 'en-US')}`,
    )
    expect(switched.getByText('p/pm failed:').parentElement?.textContent).toBe('p/pm failed: RATE_LIMIT · slow down')
    cleanup()
    expect(renderRow(live[1] as ModelFallbackChatData, zh).getByRole('status').textContent).toBe('组合 work 已从 f/fm 改用 p/pm')
  })

  it('AC-14 words combo exhaustion with and without a failure, and a switch missing its source', () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ phase: 'exhausted', to: undefined, skipped: [{ route: P, reason: 'unroutable' }] }, 'No model in combo work is available'],
      [{ phase: 'exhausted', to: undefined, from: P, failure: { code: 'QUOTA', message: 'q' } },
        'No model in combo work is available: p/pm ran out of quota'],
      [{ phase: 'switched', to: F, failure: { code: 'QUOTA', message: 'q' } },
        'Switched from f/fm to f/fm in combo work: f/fm ran out of quota'],
    ]
    for (const [data, text] of cases) {
      const row = rows([combo(1, data)])[0]
      if (row === undefined) throw new Error('row missing')
      expect(renderRow(row).getByRole('status').textContent).toBe(text)
      cleanup()
    }
    expect(rows([combo(1, { comboId: '' }), combo(2, { turn: undefined })])).toEqual([])
  })
})
