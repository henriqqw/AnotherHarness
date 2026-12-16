/** The GitHub card's data flow: status reads, browser sign-in, token sign-in, and sign-out (specs/client/0015 AC-7, AC-10). */

import { describe, expect, it, vi } from 'vitest'
import type { RemoteResult } from '@squidharness/squid-api-remotes/client'
import type { GitHubBrowserLoginEvent, GitHubConnectorStatus } from '@squidharness/squid-api-github-connector/client'
import { GitHubConnectorController, type GitHubConnectorSource } from '../src/client/github-controller.ts'

const SIGNED_OUT: GitHubConnectorStatus = { cli: 'available', version: '2.0.0', account: null, loginScopes: ['repo'] }
const ACCOUNT = { login: 'octo-fixture', host: 'github.com', gitProtocol: 'https' } as const
const SIGNED_IN: GitHubConnectorStatus = { cli: 'available', version: '2.0.0', account: ACCOUNT, loginScopes: ['repo'] }

const ok = (value: GitHubConnectorStatus): Promise<RemoteResult<GitHubConnectorStatus>> => Promise.resolve({ ok: true, value })
const refused = (code: string, message: string): Promise<RemoteResult<GitHubConnectorStatus>> =>
  Promise.resolve({ ok: false, error: { code, message, details: {} } } as RemoteResult<GitHubConnectorStatus>)

/** One scripted stream step: an event, a thrown value, or the end. */
type Scripted = GitHubBrowserLoginEvent | { readonly thrown: unknown } | 'end'

/** A scripted sign-in stream: the spec pushes events and ends or breaks it. */
class LoginStream {
  readonly signals: AbortSignal[] = []
  private queue: Array<Scripted> = []
  private wake: (() => void) | undefined

  push(item: Scripted): void {
    this.queue.push(item)
    this.wake?.()
  }

  open(signal: AbortSignal): AsyncIterable<GitHubBrowserLoginEvent> {
    this.signals.push(signal)
    const take = async (): Promise<Scripted> => {
      while (this.queue.length === 0) await new Promise<void>((resolve) => { this.wake = resolve })
      return this.queue.shift()!
    }
    return {
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          const item = await take()
          if (item === 'end') return { done: true, value: undefined }
          if ('thrown' in item) throw item.thrown
          return { done: false, value: item }
        },
      }),
    }
  }
}

function bench(overrides: Partial<GitHubConnectorSource> = {}) {
  const stream = new LoginStream()
  const source = {
    status: vi.fn(() => ok(SIGNED_OUT)),
    connectWithToken: vi.fn((_token: string) => ok(SIGNED_IN)),
    disconnect: vi.fn(() => ok(SIGNED_OUT)),
    browserLogin: vi.fn((signal: AbortSignal) => stream.open(signal)),
    ...overrides,
  }
  const controller = new GitHubConnectorController(source)
  const face = controller.inject()
  const state = () => face.hooks.githubConnector.getSnapshot()
  return { controller, face, source, stream, state }
}

const settled = () => new Promise(resolve => setTimeout(resolve, 0))

describe('GitHubConnectorController', () => {
  it('starts empty and reads nothing until the card loads', () => {
    const { source, state, controller } = bench()
    controller.invalidate()
    expect(source.status).not.toHaveBeenCalled()
    expect(state()).toEqual({ status: null, loading: false, loadFailed: false, login: { phase: 'idle' }, pending: null, error: null })
  })

  it('reads the status, keeps it across a failed reread, and clears the failure on success', async () => {
    const status = vi.fn()
      .mockImplementationOnce(() => ok(SIGNED_IN))
      .mockImplementationOnce(() => refused('github/cli-missing', 'gone'))
      .mockImplementationOnce(() => Promise.reject(new Error('socket closed')))
      .mockImplementationOnce(() => ok(SIGNED_OUT))
    const { face, state } = bench({ status })
    face.load()
    expect(state().loading).toBe(true)
    await vi.waitFor(() => { expect(state()).toMatchObject({ status: SIGNED_IN, loading: false, loadFailed: false }) })
    face.load()
    await vi.waitFor(() => { expect(state()).toMatchObject({ status: SIGNED_IN, loading: false, loadFailed: true }) })
    face.load()
    await vi.waitFor(() => { expect(status).toHaveBeenCalledTimes(3) })
    await settled()
    expect(state().loadFailed).toBe(true)
    face.load()
    await vi.waitFor(() => { expect(state()).toMatchObject({ status: SIGNED_OUT, loadFailed: false }) })
  })

  it('AC-10: queues one reread behind a running read', async () => {
    let release: () => void = () => {}
    const status = vi.fn()
      .mockImplementationOnce(() => new Promise<RemoteResult<GitHubConnectorStatus>>((resolve) => {
        release = () => { resolve({ ok: true, value: SIGNED_OUT }) }
      }))
      .mockImplementation(() => ok(SIGNED_IN))
    const { face, controller, state } = bench({ status })
    face.load()
    controller.invalidate()
    controller.invalidate()
    expect(status).toHaveBeenCalledTimes(1)
    release()
    await vi.waitFor(() => { expect(state()).toMatchObject({ status: SIGNED_IN, loading: false }) })
    expect(status).toHaveBeenCalledTimes(2)
  })

  it('AC-7: follows a browser sign-in from code to connected, then rereads the status', async () => {
    const { face, stream, state, source } = bench()
    face.connect()
    expect(state().login).toEqual({ phase: 'starting' })
    stream.push({ kind: 'code', code: 'ABCD-1234', url: 'https://github.com/login/device' })
    await vi.waitFor(() => { expect(state().login).toEqual({ phase: 'code', code: 'ABCD-1234', url: 'https://github.com/login/device' }) })
    stream.push({ kind: 'connected', account: ACCOUNT })
    await vi.waitFor(() => { expect(state().login).toEqual({ phase: 'idle' }) })
    expect(source.status).toHaveBeenCalledOnce()
  })

  it('reports a failed sign-in with its reason and message', async () => {
    const { face, stream, state } = bench()
    face.connect()
    stream.push({ kind: 'failed', reason: 'timeout', message: 'gh did not finish' })
    await vi.waitFor(() => { expect(state().login).toEqual({ phase: 'failed', reason: 'timeout', message: 'gh did not finish' }) })
  })

  it('reports a stream that ends or breaks without an outcome as unavailable', async () => {
    const ended = bench()
    ended.face.connect()
    ended.stream.push('end')
    await vi.waitFor(() => { expect(ended.state().login).toEqual({ phase: 'failed', reason: 'unavailable', message: '' }) })

    const broken = bench()
    broken.face.connect()
    broken.stream.push({ thrown: new Error('stream reset') })
    await vi.waitFor(() => { expect(broken.state().login).toEqual({ phase: 'failed', reason: 'unavailable', message: 'stream reset' }) })

    const thrown = bench()
    thrown.face.connect()
    thrown.stream.push({ thrown: 'refused' })
    await vi.waitFor(() => { expect(thrown.state().login).toEqual({ phase: 'failed', reason: 'unavailable', message: 'refused' }) })
  })

  it('AC-7: cancelling aborts the stream and ignores what it still delivers; a new sign-in replaces the old one', async () => {
    const { face, stream, state } = bench()
    face.connect()
    face.cancelLogin()
    expect(stream.signals[0]!.aborted).toBe(true)
    expect(state().login).toEqual({ phase: 'idle' })
    stream.push({ kind: 'code', code: 'LATE-0000', url: 'https://github.com/login/device' })
    await settled()
    expect(state().login).toEqual({ phase: 'idle' })

    face.connect()
    face.connect()
    expect(stream.signals[1]!.aborted).toBe(true)
    expect(stream.signals[2]!.aborted).toBe(false)
    stream.push({ kind: 'code', code: 'WXYZ-9876', url: 'https://github.com/login/device' })
    await vi.waitFor(() => { expect(state().login).toMatchObject({ phase: 'code' }) })
    face.cancelLogin()
    face.cancelLogin()
    expect(state().login).toEqual({ phase: 'idle' })
  })

  it('AC-7: a token sign-in passes the token through and keeps it out of the snapshot', async () => {
    const { face, source, state } = bench()
    const pending = face.saveToken('placeholder-token-value')
    expect(state().pending).toBe('token')
    await expect(pending).resolves.toBe(true)
    expect(source.connectWithToken).toHaveBeenCalledWith('placeholder-token-value')
    expect(state()).toMatchObject({ pending: null, status: SIGNED_IN, error: null })
    expect(JSON.stringify(state())).not.toContain('placeholder-token-value')
  })

  it('reports a refused token sign-in and a transport failure as action errors', async () => {
    const connectWithToken = vi.fn()
      .mockImplementationOnce(() => refused('github/login-failed', 'HTTP 401'))
      .mockImplementationOnce(() => Promise.reject(new Error('offline')))
    const { face, state } = bench({ connectWithToken })
    await expect(face.saveToken('x')).resolves.toBe(false)
    expect(state().error).toEqual({ action: 'token', code: 'github/login-failed', message: 'HTTP 401' })
    await expect(face.saveToken('x')).resolves.toBe(false)
    expect(state().error).toEqual({ action: 'token', code: 'unavailable', message: 'offline' })
  })

  it('AC-7: signs out, and reports a refused sign-out', async () => {
    const disconnect = vi.fn()
      .mockImplementationOnce(() => ok(SIGNED_OUT))
      .mockImplementationOnce(() => refused('github/logout-failed', 'keyring locked'))
    const { face, state } = bench({ disconnect })
    face.disconnect()
    expect(state().pending).toBe('disconnect')
    await vi.waitFor(() => { expect(state()).toMatchObject({ pending: null, status: SIGNED_OUT }) })
    face.disconnect()
    await vi.waitFor(() => { expect(state().error).toEqual({ action: 'disconnect', code: 'github/logout-failed', message: 'keyring locked' }) })
  })

  it('stops publishing after dispose and cancels a running sign-in', async () => {
    let release: () => void = () => {}
    const status = vi.fn(() => new Promise<RemoteResult<GitHubConnectorStatus>>((resolve) => {
      release = () => { resolve({ ok: true, value: SIGNED_IN }) }
    }))
    const { face, controller, stream, state } = bench({ status })
    face.load()
    face.connect()
    const token = face.saveToken('x')
    controller.dispose()
    expect(stream.signals[0]!.aborted).toBe(true)
    release()
    await expect(token).resolves.toBe(true)
    await settled()
    expect(state()).toMatchObject({ status: null, loading: true, pending: 'token' })
    face.load()
    expect(status).toHaveBeenCalledOnce()
    face.connect()
    face.cancelLogin()
    expect(stream.signals).toHaveLength(1)
    expect(state().login).toEqual({ phase: 'starting' })
  })

  it('ignores a stream failure that arrives after the sign-in was cancelled', async () => {
    const { face, stream, state } = bench()
    face.connect()
    face.cancelLogin()
    stream.push({ thrown: new Error('aborted') })
    await settled()
    expect(state().login).toEqual({ phase: 'idle' })
  })

  it('reads a non-Error transport rejection as unavailable', async () => {
    // A transport may reject with a bare string; the controller must still name it.
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors
    const { face, state } = bench({ disconnect: () => Promise.reject('closed') })
    face.disconnect()
    await vi.waitFor(() => { expect(state().error).toEqual({ action: 'disconnect', code: 'unavailable', message: 'closed' }) })
  })
})
