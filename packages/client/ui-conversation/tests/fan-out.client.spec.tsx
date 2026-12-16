// @vitest-environment jsdom
/** Prompt fan-out (spec session/0004): creation, forking, the picker, the compare view, and failure isolation. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import type { Context } from '@squidharness/cordis'
import type { SessionEventLikeEntry } from '@squidharness/squid-api-session-controller/client'
import type { ModelCatalog } from '@squidharness/squid-api-session-controller/types'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import { makeTranslate } from '@squidharness/squid-client-test-runtime'
import type { SessionId } from '@squidharness/squid-session/types'
import { en } from '../src/client/locales.ts'
import {
  canFanOut, FAN_OUT_GROUP_LIMIT, FAN_OUT_STORAGE_KEY, FanOutGroups, groupOf, memberResult, parseStoredGroups, runFanOut,
  type FanOutChoice, type FanOutGroup, type FanOutOperations,
} from '../src/client/fanout/fan-out.ts'
import { fanOutOperations, groupsOf, type FanOutResults } from '../src/client/fanout/entry.ts'
import { FanOutButton, type FanOutButtonProps, type FanOutCatalogState } from '../src/client/fanout/FanOutButton.tsx'
import { FanOutDock, type FanOutDockProps } from '../src/client/fanout/FanOutDock.tsx'

afterEach(cleanup)

const sid = (id: string): SessionId => id as SessionId
const SOURCE = sid('source')

const choices: FanOutChoice[] = [
  { model: { provider: 'deepseek', model: 'deepseek-chat' }, label: 'DeepSeek Chat' },
  { model: { provider: 'deepseek', model: 'deepseek-reasoner' }, label: 'DeepSeek Reasoner' },
  { model: { provider: 'local', model: 'qwen' }, label: 'Qwen' },
]

/** Fake Host operations that record every call and number new Sessions. */
function operations(overrides: Partial<FanOutOperations> = {}) {
  let next = 0
  const calls: string[] = []
  const ops = {
    create: vi.fn<FanOutOperations['create']>(() => Promise.resolve(sid(`created-${++next}`))),
    fork: vi.fn<FanOutOperations['fork']>(() => Promise.resolve(sid(`forked-${++next}`))),
    selectModel: vi.fn<FanOutOperations['selectModel']>((id, model) => {
      calls.push(`model ${id} ${model.model}`)
      return Promise.resolve()
    }),
    prompt: vi.fn<FanOutOperations['prompt']>((id, text) => {
      calls.push(`prompt ${id} ${text}`)
      return Promise.resolve()
    }),
    open: vi.fn<FanOutOperations['open']>((id) => { calls.push(`open ${id}`) }),
    ...overrides,
  }
  return { ops, calls }
}

function request(blank: boolean, picked: readonly FanOutChoice[] = choices) {
  return { id: 'group-1', sourceId: SOURCE, blank, prompt: 'Explain the bug', choices: picked, now: 1000 }
}

let seq = 0
function event(type: string, time: number, data: unknown): SessionEventLikeEntry {
  return { type: 'event', event: { type, seq: seq++, time, data } } as unknown as SessionEventLikeEntry
}

function userMessage(text: string, time: number): SessionEventLikeEntry {
  return event('user/message', time, { id: `m${seq}`, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] })
}

function assistant(turn: number, text: string, usage?: { inputTokens: number; outputTokens: number }): SessionEventLikeEntry {
  return event('assistant/message', 0, {
    turn, step: 1, stream: [],
    message: { role: 'assistant', content: text === '' ? [{ type: 'tool-call', id: 'c', name: 'x', arguments: '{}' }] : [{ type: 'text', text }] },
    ...usage === undefined ? {} : { usage },
  })
}

/** A finished fan-out turn after one earlier turn the fork inherited. */
function finishedTurn(reply: string, reason: unknown = { kind: 'completed' }): SessionEventLikeEntry[] {
  return [
    event('turn/start', 100, { turn: 1 }), userMessage('earlier', 100), assistant(1, 'earlier reply'), event('turn/end', 200, { turn: 1, reason: { kind: 'completed' } }),
    event('turn/start', 10_000, { turn: 2 }), userMessage('Explain the bug', 10_000),
    assistant(2, '', { inputTokens: 1200, outputTokens: 30 }), assistant(2, reply, { inputTokens: 1300, outputTokens: 1_500_000 }),
    event('turn/end', 14_200, { turn: 2, reason }),
  ]
}

function hook<T>(store: { subscribe: (listener: () => void) => () => void; getSnapshot: () => T }) {
  return <S,>(select: (value: T) => S): S => select(useSyncExternalStore(store.subscribe, store.getSnapshot))
}

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

describe('fan-out orchestration', () => {
  it('AC-1: creates one Session per chosen model, selects its model, sends the same prompt, and opens it as a tab', async () => {
    const { ops, calls } = operations()
    const group = await runFanOut(ops, request(true))
    expect(ops.create).toHaveBeenCalledTimes(3)
    expect(ops.fork).not.toHaveBeenCalled()
    expect(group).toEqual({
      id: 'group-1', sourceId: SOURCE, prompt: 'Explain the bug', createdAt: 1000, forked: false,
      members: choices.map((choice, at) => ({ ...choice, sessionId: `created-${at + 1}` })),
    })
    // Each member's model is chosen (and logged by the Host) before its prompt is sent.
    for (const [at, choice] of choices.entries()) {
      const id = `created-${at + 1}`
      expect(calls.indexOf(`model ${id} ${choice.model.model}`)).toBeLessThan(calls.indexOf(`prompt ${id} Explain the bug`))
    }
    expect(vi.mocked(ops.open).mock.calls.map(([id]) => id)).toEqual(['created-1', 'created-2', 'created-3'])
    expect(canFanOut(1)).toBe(false)
    expect(canFanOut(5)).toBe(false)
    await expect(runFanOut(ops, request(true, choices.slice(0, 1)))).rejects.toThrow(RangeError)
  })

  it('AC-1: selects the model through session.selectModel and creates members in the source Workspace', async () => {
    const selectModel = vi.fn(() => Promise.resolve({ ok: true, value: { selected: {} } }))
    const create = vi.fn(() => Promise.resolve(sid('new')))
    const fork = vi.fn(() => Promise.resolve(sid('child')))
    const prompt = vi.fn(() => Promise.resolve({ ok: true }))
    const openSession = vi.fn()
    const list = { byId: { [SOURCE]: { cwd: '/work/app', blank: false } } }
    const workspaces = { list: { getSnapshot: () => ({ items: [{ workspaceId: 'ws-1', sessionIds: [SOURCE] }] }) } }
    const ctx = {
      get: (name: string) => name === 'uiWorkspace' ? { openSession } : name === 'workspaces' ? workspaces : undefined,
      sessions: {
        list: { getSnapshot: () => list },
        create, fork,
        using: (_id: SessionId, _options: unknown, operation: (reference: unknown) => unknown) =>
          operation({ ready: Promise.resolve({ session: { prompt } }) }),
      },
      remote: { session: { selectModel } },
    } as unknown as Context
    const ops = fanOutOperations(ctx, SOURCE)
    expect(await ops.create()).toBe('new')
    expect(create).toHaveBeenLastCalledWith({ workspaceId: 'ws-1' })
    await ops.selectModel(sid('new'), { provider: 'deepseek', model: 'deepseek-chat' })
    expect(selectModel).toHaveBeenCalledWith({ sessionId: 'new', provider: 'deepseek', model: 'deepseek-chat' })
    await ops.prompt(sid('new'), 'Explain the bug')
    expect(prompt).toHaveBeenCalledWith([{ type: 'text', text: 'Explain the bug' }], 'queue')
    ops.open(sid('new'))
    expect(openSession).toHaveBeenCalledWith('new')
    // Without a Workspace the member uses the source directory.
    workspaces.list.getSnapshot = () => ({ items: [] })
    await ops.create()
    expect(create).toHaveBeenLastCalledWith({ cwd: '/work/app' })
    const bare = fanOutOperations({
      get: () => undefined, remote: ctx.remote,
      sessions: { create, fork, list: { getSnapshot: () => ({ byId: {} }) } },
    } as unknown as Context, SOURCE)
    await bare.create()
    expect(create).toHaveBeenLastCalledWith({})
    // Refusals surface with the Host's code.
    selectModel.mockResolvedValueOnce({ ok: false, error: { code: 'session/model-unavailable', message: 'gone' } } as never)
    await expect(ops.selectModel(sid('new'), choices[0]!.model)).rejects.toThrow('session/model-unavailable: gone')
    prompt.mockResolvedValueOnce({ ok: false, error: { code: 'session/agent-busy', message: 'busy' } } as never)
    await expect(ops.prompt(sid('new'), 'x')).rejects.toThrow('session/agent-busy: busy')
    expect(await ops.fork()).toBe('child')
  })

  it('AC-2: a non-blank conversation forks every member from its last completed turn', async () => {
    const { ops } = operations()
    const group = await runFanOut(ops, request(false, choices.slice(0, 2)))
    expect(ops.fork).toHaveBeenCalledTimes(2)
    expect(ops.create).not.toHaveBeenCalled()
    expect(group.forked).toBe(true)
    // The fork names no boundary, so the Host cuts at the latest completed turn.
    const fork = vi.fn(() => Promise.resolve(sid('child')))
    await fanOutOperations({ get: () => undefined, sessions: { fork } } as unknown as Context, SOURCE).fork()
    expect(fork).toHaveBeenCalledWith({ sessionId: SOURCE })
  })

  it('AC-4: a failing member leaves the others running and records where it failed', async () => {
    const { ops } = operations({
      prompt: vi.fn((id: SessionId) => id === 'created-2' ? Promise.reject(new Error('session/agent-busy')) : Promise.resolve()),
      selectModel: vi.fn((id: SessionId) => id === 'created-3' ? Promise.reject(new Error('model gone')) : Promise.resolve()),
    })
    const first = await runFanOut({ ...ops, create: vi.fn().mockRejectedValueOnce('offline').mockResolvedValue(sid('created-x')) }, request(true))
    expect(first.members[0]).toEqual({ ...choices[0], failure: { stage: 'session', message: 'offline' } })
    expect(first.members.slice(1).map(member => member.failure)).toEqual([undefined, undefined])
    vi.mocked(ops.prompt).mockClear()
    const group = await runFanOut(ops, request(true))
    expect(group.members.map(member => member.failure?.stage)).toEqual([undefined, 'prompt', 'model'])
    expect(group.members[1]).toMatchObject({ sessionId: 'created-2', failure: { message: 'session/agent-busy' } })
    expect(ops.prompt).toHaveBeenCalledTimes(2)
  })
})

describe('fan-out results', () => {
  it('AC-3: reads the final reply, duration and token usage of the fan-out turn', () => {
    expect(memberResult(finishedTurn('Use a lock.'), 'Explain the bug')).toEqual({
      status: 'done', reply: 'Use a lock.', durationMs: 4200, usage: { input: 2500, output: 1_500_030 },
    })
    const running = finishedTurn('partial').slice(0, -1)
    expect(memberResult(running, 'Explain the bug')).toEqual({ status: 'running', reply: 'partial', usage: { input: 2500, output: 1_500_030 } })
    expect(memberResult([event('turn/start', 1, { turn: 1 }), userMessage('Explain the bug', 1)], 'Explain the bug'))
      .toEqual({ status: 'running', reply: '' })
    expect(memberResult(finishedTurn('x').slice(0, 4), 'Explain the bug')).toEqual({ status: 'pending', reply: '' })
    expect(memberResult([userMessage('Explain the bug', 1)], 'Explain the bug')).toEqual({ status: 'pending', reply: '' })
    expect(memberResult([{ type: 'transient' } as unknown as SessionEventLikeEntry], 'Explain the bug').status).toBe('pending')
  })

  it('AC-4: marks a turn that ended in an error or a stop as failed', () => {
    expect(memberResult(finishedTurn('', { kind: 'error', error: { code: 'RATE_LIMIT', message: 'rate limited' } }), 'Explain the bug'))
      .toMatchObject({ status: 'failed', error: 'rate limited', durationMs: 4200 })
    expect(memberResult(finishedTurn('', { kind: 'aborted', reason: { kind: 'user' } }), 'Explain the bug'))
      .toMatchObject({ status: 'failed', error: 'aborted' })
    expect(memberResult(finishedTurn('cut', { kind: 'max-tokens' }), 'Explain the bug')).toMatchObject({ status: 'done', reply: 'cut' })
  })

  it('remembers groups across a reload and finds a Session\'s latest group', () => {
    const storage = memoryStorage()
    const groups = new FanOutGroups(storage)
    const group: FanOutGroup = {
      id: 'g1', sourceId: SOURCE, prompt: 'p', createdAt: 1, forked: true,
      members: [{ ...choices[0]!, sessionId: sid('a') }, { ...choices[1]!, failure: { stage: 'session', message: 'x' } }],
    }
    groups.record(group)
    groups.record({ ...group, id: 'g2', members: [{ ...choices[0]!, sessionId: sid('b') }] })
    groups.record(group)
    const reloaded = new FanOutGroups(storage).state.getSnapshot()
    expect(reloaded.map(entry => entry.id)).toEqual(['g2', 'g1'])
    expect(groupOf(reloaded, sid('a'))?.id).toBe('g1')
    expect(groupOf(reloaded, SOURCE)?.id).toBe('g1')
    expect(groupOf(reloaded, sid('b'))?.id).toBe('g2')
    expect(groupOf(reloaded, sid('other'))).toBeUndefined()
    expect(parseStoredGroups(null)).toEqual([])
    expect(parseStoredGroups('{')).toEqual([])
    expect(parseStoredGroups('{}')).toEqual([])
    expect(parseStoredGroups(JSON.stringify([null, { ...group, members: [{ model: {} }] }, { ...group, members: [{ ...choices[0], failure: { stage: 'x' } }] }, group]))).toEqual([group])
    const many = Array.from({ length: FAN_OUT_GROUP_LIMIT + 3 }, (_, at) => ({ ...group, id: `g${at}` }))
    expect(parseStoredGroups(JSON.stringify(many))).toHaveLength(FAN_OUT_GROUP_LIMIT)
    expect(storage.values.has(FAN_OUT_STORAGE_KEY)).toBe(true)
    const blocked = new FanOutGroups({ getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } })
    blocked.record(group)
    expect(blocked.state.getSnapshot()).toEqual([group])
    expect(new FanOutGroups(undefined).state.getSnapshot()).toEqual([])
  })

  it('lists routable providers and their models in the picker', () => {
    const catalog = {
      default: { provider: 'deepseek', model: 'deepseek-chat' }, routableProviders: ['deepseek', 'empty'], failures: [],
      groups: [
        { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }, { id: 'raw', name: '' }] },
        { id: 'offline', name: 'Offline', models: [{ id: 'm', name: 'M' }] },
        { id: 'empty', name: 'Empty', models: [] },
      ],
    } as unknown as ModelCatalog
    expect(groupsOf(catalog)).toEqual([{
      id: 'deepseek', name: 'DeepSeek', choices: [
        { model: { provider: 'deepseek', model: 'deepseek-chat' }, label: 'DeepSeek Chat' },
        { model: { provider: 'deepseek', model: 'raw' }, label: 'raw' },
      ],
    }])
  })
})

describe('fan-out picker', () => {
  function mountButton(options: { draft?: string; subagent?: boolean; catalog?: FanOutCatalogState; send?: FanOutButtonProps['sendFanOut'] } = {}) {
    const catalog = createSnapshotStore<FanOutCatalogState>(options.catalog ?? {
      status: 'ready',
      groups: [
        { id: 'deepseek', name: 'DeepSeek', choices: choices.slice(0, 2) },
        { id: 'local', name: 'Local', choices: [...choices.slice(2), { model: { provider: 'local', model: 'llama' }, label: 'Llama' }, { model: { provider: 'local', model: 'phi' }, label: 'Phi' }] },
      ],
    })
    const input = { draft: options.draft ?? 'Explain the bug', phase: 'plain', attachmentIds: [] }
    const setDraft = vi.fn()
    const loadModelCatalog = vi.fn()
    const sendFanOut = vi.fn<FanOutButtonProps['sendFanOut']>(options.send ?? ((sourceId, prompt, picked) => Promise.resolve({
      id: 'g', sourceId, prompt, createdAt: 1, forked: true, members: picked.map((choice, at) => ({ ...choice, sessionId: sid(`m${at}`) })),
    })))
    const props = {
      sessionId: SOURCE,
      useSession: (select: (value: unknown) => unknown) => select({ subagent: options.subagent === true ? {} : null }),
      useInput: (select: (value: unknown) => unknown) => select(input),
      inputActions: { setDraft },
      useFanOutCatalog: hook(catalog),
      loadModelCatalog,
      sendFanOut,
      t: makeTranslate(en),
    } as unknown as FanOutButtonProps
    return { view: render(<FanOutButton {...props} />), setDraft, sendFanOut, loadModelCatalog, catalog }
  }

  it('AC-1: picks two to four models, states the number of runs, and sends the draft to each', async () => {
    const { view, sendFanOut, setDraft } = mountButton()
    fireEvent.click(view.getByRole('button', { name: en['fanout.open'] }))
    expect(screen.getByRole('dialog', { name: en['fanout.title'] })).toBeTruthy()
    const send = (): HTMLElement => screen.getByRole('button', { name: /^Send \d×$/u })
    expect(screen.getByRole('status').textContent).toBe('0 runs will start')
    expect((send() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('DeepSeek Chat'))
    expect(screen.getByRole('status').textContent).toBe('1 run will start')
    expect((send() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Qwen'))
    fireEvent.click(screen.getByLabelText('DeepSeek Reasoner'))
    fireEvent.click(screen.getByLabelText('Llama'))
    // A fifth model cannot be chosen.
    expect(screen.getByLabelText<HTMLInputElement>('Phi').disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Llama'))
    expect(screen.getByRole('status').textContent).toBe('3 runs will start')
    await act(async () => {
      fireEvent.click(send())
      await Promise.resolve()
    })
    expect(sendFanOut).toHaveBeenCalledWith(SOURCE, 'Explain the bug', [choices[0], choices[2], choices[1]])
    expect(setDraft).toHaveBeenCalledWith('')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('AC-4: keeps the draft and says so when no member could start', async () => {
    const { view, setDraft } = mountButton({
      send: (sourceId, prompt, picked) => Promise.resolve({
        id: 'g', sourceId, prompt, createdAt: 1, forked: true, members: picked.map(choice => ({ ...choice, failure: { stage: 'session', message: 'offline' } })),
      }),
    })
    fireEvent.click(view.getByRole('button', { name: en['fanout.open'] }))
    fireEvent.click(screen.getByLabelText('DeepSeek Chat'))
    fireEvent.click(screen.getByLabelText('Qwen'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send 2×' }))
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toBe(en['fanout.allFailed'])
    expect(setDraft).not.toHaveBeenCalled()
  })

  it('is unavailable without a plain draft, hidden for subagents, and loads the catalog on demand', async () => {
    expect((mountButton({ draft: '  ' }).view.getByRole('button', { name: en['fanout.open'] }) as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    expect((mountButton({ draft: '/model' }).view.getByRole('button', { name: en['fanout.open'] }) as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    expect(mountButton({ subagent: true }).view.container.textContent).toBe('')
    cleanup()
    const { view, loadModelCatalog, catalog } = mountButton({ catalog: { status: 'idle', groups: [] } })
    fireEvent.click(view.getByRole('button', { name: en['fanout.open'] }))
    expect(loadModelCatalog).toHaveBeenCalledTimes(1)
    expect(screen.getByText(en['fanout.loading'])).toBeTruthy()
    act(() => { catalog.set({ status: 'error', groups: [] }) })
    fireEvent.click(screen.getByRole('button', { name: en['fanout.retry'] }))
    expect(loadModelCatalog).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: en['fanout.cancel'] }))
    expect(screen.queryByRole('dialog')).toBeNull()
    cleanup()
    const rejected = mountButton({ send: () => Promise.reject(new Error('offline')) })
    fireEvent.click(rejected.view.getByRole('button', { name: en['fanout.open'] }))
    fireEvent.click(screen.getByLabelText('DeepSeek Chat'))
    fireEvent.click(screen.getByLabelText('Qwen'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send 2×' }))
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toBe('offline')
  })
})

describe('fan-out compare view', () => {
  function mountDock(sessionId: SessionId, groups: readonly FanOutGroup[], results: FanOutResults) {
    const groupStore = createSnapshotStore(groups)
    const resultStore = createSnapshotStore(results)
    const stop = vi.fn()
    const watchGroup = vi.fn(() => stop)
    const openSession = vi.fn()
    const props = {
      sessionId,
      useFanOutGroups: hook(groupStore),
      useFanOutResults: hook(resultStore),
      watchGroup, openSession,
      t: makeTranslate(en),
    } as unknown as FanOutDockProps
    return { view: render(<FanOutDock {...props} />), watchGroup, stop, openSession, resultStore }
  }

  const group: FanOutGroup = {
    id: 'g1', sourceId: SOURCE, prompt: 'Explain the bug', createdAt: 1, forked: true,
    members: [
      { ...choices[0]!, sessionId: sid('a') },
      { ...choices[1]!, sessionId: sid('b') },
      { ...choices[2]!, failure: { stage: 'session', message: 'session/fork-unavailable' } },
    ],
  }

  it('AC-3: lists each final reply with its model, duration and usage', () => {
    const { view, watchGroup, stop, openSession } = mountDock(sid('a'), [group], {
      [sid('a')]: memberResult(finishedTurn('Use a lock.'), 'Explain the bug'),
      [sid('b')]: { status: 'done', reply: 'Retry later.', durationMs: 75_000, usage: { input: 12, output: 3400 } },
    })
    fireEvent.click(view.getByRole('button', { name: /fan-out 2\/3/u }))
    expect(watchGroup).toHaveBeenCalledWith(group)
    const columns = [...document.querySelectorAll('[data-fan-out-member]')]
    expect(columns.map(column => column.getAttribute('data-fan-out-member'))).toEqual(['DeepSeek Chat', 'DeepSeek Reasoner', 'Qwen'])
    expect(columns.map(column => column.getAttribute('data-fan-out-status'))).toEqual(['done', 'done', 'failed'])
    expect(columns[0]?.querySelector('[data-fan-out-reply]')?.textContent).toBe('Use a lock.')
    expect(columns[0]?.querySelector('[data-fan-out-duration]')?.textContent).toBe('4s')
    expect(columns[0]?.querySelector('[data-fan-out-usage]')?.textContent).toBe('in 2.5k · out 1.5M')
    expect(columns[1]?.querySelector('[data-fan-out-duration]')?.textContent).toBe('1m 15s')
    expect(columns[1]?.querySelector('[data-fan-out-usage]')?.textContent).toBe('in 12 · out 3.4k')
    expect(columns[0]?.getAttribute('aria-current')).toBe('true')
    // AC-4: the failed member is marked with its reason, the others are unaffected.
    expect(columns[2]?.querySelector('[role="alert"]')?.textContent).toBe('session/fork-unavailable')
    expect(columns[2]?.querySelector('[data-fan-out-duration]')?.textContent).toBe('—')
    fireEvent.click(screen.getByRole('button', { name: en['fanout.openMember'] }))
    expect(openSession).toHaveBeenCalledWith('b')
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('AC-3: finds its group after a reload from any member or the source, and shows pending members', () => {
    const { view } = mountDock(SOURCE, [group], {})
    fireEvent.click(view.getByRole('button', { name: /compare/u }))
    const columns = [...document.querySelectorAll('[data-fan-out-member]')]
    expect(columns.map(column => column.getAttribute('data-fan-out-status'))).toEqual(['pending', 'pending', 'failed'])
    expect(columns[0]?.querySelector('[data-fan-out-reply]')?.textContent).toBe(en['fanout.noReply'])
    fireEvent.click(screen.getByRole('button', { name: en['fanout.close'] }))
    expect(screen.queryByRole('dialog')).toBeNull()
    cleanup()
    expect(mountDock(sid('elsewhere'), [group], {}).view.container.textContent).toBe('')
  })
})

describe('fan-out sub-plugin', () => {
  it('registers the control and the strip, sends, remembers the group, and watches member results', async () => {
    const { fanOutEntry } = await import('../src/client/fanout/entry.ts')
    expect(fanOutEntry.inject).toEqual(['slots', 'sessions', 'remote', 'uiWorkspace', 'locale'])
    const registered = new Map<string, { inject: () => unknown }>()
    const register = vi.fn((options: { name: string; inject: () => unknown }) => {
      registered.set(options.name, options)
      return () => undefined
    })
    const inject = vi.fn((_name: string, callback: () => () => void) => callback())
    const modelCatalog = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: { code: 'x', message: 'y' } })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ ok: true, value: { default: choices[0]!.model, routableProviders: ['deepseek'], failures: [], groups: [{ id: 'deepseek', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] }] } })
    const events = createSnapshotStore({ entries: finishedTurn('Use a lock.'), hasMore: false, change: { kind: 'replace', entries: [] } })
    const released: string[] = []
    let failOpen = false
    const retain = vi.fn((id: SessionId) => ({
      ready: failOpen ? Promise.reject(new Error('gone')) : Promise.resolve({ eventSource: events }),
      release: () => { released.push(id) },
    }))
    let next = 0
    const openSession = vi.fn<(id: SessionId) => void>()
    const ctx = {
      slots: { inject, register },
      get: (name: string) => name === 'uiWorkspace' ? { openSession } : undefined,
      remote: { session: { modelCatalog, selectModel: () => Promise.resolve({ ok: true, value: {} }) } },
      sessions: {
        list: { getSnapshot: () => ({ byId: { [SOURCE]: { blank: false } } }) },
        fork: () => Promise.resolve(sid(`child-${++next}`)),
        using: (_id: SessionId, _options: unknown, operation: (reference: unknown) => unknown) =>
          operation({ ready: Promise.resolve({ session: { prompt: () => Promise.resolve({ ok: true }) } }) }),
        retain,
      },
    }
    fanOutEntry.apply(ctx as never)
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ name: 'conversation.input.right', id: 'fan-out' }), FanOutButton)
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ name: 'conversation.composer.dock', id: 'fan-out' }), FanOutDock)
    const button = registered.get('conversation.input.right')!.inject() as FanOutButtonProps & { hooks: { fanOutCatalog: { getSnapshot: () => FanOutCatalogState } } }
    const dock = registered.get('conversation.composer.dock')!.inject() as FanOutDockProps & {
      hooks: { fanOutGroups: { getSnapshot: () => readonly FanOutGroup[] }; fanOutResults: { getSnapshot: () => FanOutResults } }
    }
    const loaded = async (): Promise<FanOutCatalogState> => {
      button.loadModelCatalog()
      button.loadModelCatalog()
      await new Promise(resolve => setTimeout(resolve, 0))
      return button.hooks.fanOutCatalog.getSnapshot()
    }
    expect((await loaded()).status).toBe('error')
    expect((await loaded()).status).toBe('error')
    expect(await loaded()).toEqual({ status: 'ready', groups: [{ id: 'deepseek', name: 'DeepSeek', choices: [choices[0]] }] })
    expect(modelCatalog).toHaveBeenCalledTimes(3)

    const group = await button.sendFanOut(SOURCE, 'Explain the bug', choices.slice(0, 2))
    expect(group.forked).toBe(true)
    expect(group.members.map(member => member.sessionId)).toEqual(['child-1', 'child-2'])
    expect(openSession.mock.calls.map(([id]) => id)).toEqual(['child-1', 'child-2'])
    expect(dock.hooks.fanOutGroups.getSnapshot()).toEqual([group])
    dock.openSession(sid('child-2'))
    expect(openSession).toHaveBeenLastCalledWith('child-2')

    const stop = dock.watchGroup({ ...group, members: [...group.members, { ...choices[2]!, failure: { stage: 'session', message: 'x' } }] })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(dock.hooks.fanOutResults.getSnapshot()['child-1' as SessionId]).toMatchObject({ status: 'done', reply: 'Use a lock.' })
    act(() => { events.set({ ...events.getSnapshot(), entries: finishedTurn('Use two locks.') }) })
    expect(dock.hooks.fanOutResults.getSnapshot()['child-2' as SessionId]).toMatchObject({ reply: 'Use two locks.' })
    stop()
    expect(released).toEqual(['child-1', 'child-2'])
    // A member that cannot open, or one released before it opened, keeps its pending result.
    failOpen = true
    const stopFailed = dock.watchGroup(group)
    stopFailed()
    failOpen = false
    const early = dock.watchGroup(group)
    early()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(released).toHaveLength(6)
  })
})
