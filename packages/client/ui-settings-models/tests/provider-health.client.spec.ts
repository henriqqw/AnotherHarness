/** The Models page's in-memory provider health (llm/0004 AC-14, client/0004 AC-3 and AC-24). */
import { describe, expect, it, vi } from 'vitest'
import type { ProviderCheck, ProviderCheckResult } from '@anotherharness/ah-llm-health/client'
import { healthView, ProviderHealthStore } from '../src/client/health.ts'
import type { HealthOperations } from '../src/client/health.ts'
import { en, zh } from '../src/client/locales.ts'

const check = (provider: string, result: ProviderCheckResult, checkedAt = 0): ProviderCheck =>
  ({ provider, checkedAt, result })
const ok = <T>(value: T) => ({ ok: true as const, value })
/** A Remote refusal; the page reads only its code. */
const refused = (code: string) => ({ ok: false as const, error: { code, message: code, details: {} } }) as never

function operations(overrides: Partial<HealthOperations> = {}) {
  return {
    check: vi.fn<HealthOperations['check']>(overrides.check
      ?? (provider => Promise.resolve(ok(check(provider, { kind: 'ok', latencyMs: 5, keyVerified: true }))))),
    checkAll: vi.fn<HealthOperations['checkAll']>(overrides.checkAll ?? (() => Promise.resolve(ok([])))),
    siteIcon: vi.fn<HealthOperations['siteIcon']>(overrides.siteIcon
      ?? (() => Promise.resolve(ok({ icon: 'data:image/png;base64,AA==' })))),
  }
}

const copy = { t: (key: keyof typeof en) => en[key], formatTime: (at: number) => `t${String(at)}` }

describe('healthView', () => {
  it('llm/0004 AC-14 words every result the way the spec lists it', () => {
    const view = (result: ProviderCheckResult) => healthView({ kind: 'checked', check: check('p', result, 1000) }, copy)
    expect(view({ kind: 'ok', latencyMs: 12, modelCount: 3, keyVerified: false }))
      .toEqual({ state: 'done', label: 'Connected · 12 ms · 3 models · key not verified' })
    expect(view({ kind: 'ok', latencyMs: 12, keyVerified: true })).toEqual({ state: 'done', label: 'Connected · 12 ms' })
    expect(view({ kind: 'auth' })).toEqual({ state: 'error', label: en.healthNoKey })
    expect(view({ kind: 'auth', status: 401 })).toEqual({ state: 'error', label: 'Key rejected (401)' })
    expect(view({ kind: 'rate-limited' })).toEqual({ state: 'warning', label: en.healthRateLimited })
    expect(view({ kind: 'rate-limited', retryAfterMs: 500 }))
      .toEqual({ state: 'warning', label: 'Rate limited · try again after t1500' })
    expect(view({ kind: 'unreachable', timedOut: true })).toEqual({ state: 'error', label: en.healthTimedOut })
    expect(view({ kind: 'unreachable', timedOut: false })).toEqual({ state: 'error', label: en.healthUnreachable })
    expect(view({ kind: 'unverifiable', status: 404 })).toEqual({ state: 'warning', label: en.healthUnverifiable })
    expect(view({ kind: 'error', status: 500 })).toEqual({ state: 'error', label: 'Unexpected reply (500)' })
    expect(healthView({ kind: 'checking' }, copy)).toEqual({ state: 'ongoing', label: en.healthChecking })
    expect(healthView({ kind: 'failed' }, copy)).toEqual({ state: 'error', label: en.healthFailed })
  })

  it('leaves a placeholder the template does not fill as written', () => {
    const view = healthView(
      { kind: 'checked', check: check('p', { kind: 'error', status: 502 }) },
      { t: key => key === 'healthError' ? 'Bad reply {status} {detail}' : en[key], formatTime: String },
    )
    expect(view.label).toBe('Bad reply 502 {detail}')
  })

  it('AC-23 words the results in Chinese too', () => {
    const view = healthView(
      { kind: 'checked', check: check('p', { kind: 'ok', latencyMs: 7, modelCount: 2, keyVerified: false }) },
      { t: key => zh[key], formatTime: String },
    )
    expect(view.label).toBe('已连接 · 7 毫秒 · 2 个模型 · 密钥未验证')
  })
})

describe('ProviderHealthStore', () => {
  it('AC-24 asks nothing until attached and clicked, and forgets everything when detached', async () => {
    const health = new ProviderHealthStore()
    await health.check('openai')
    await health.checkAll(['openai'])
    expect(await health.siteIcon('openai')).toEqual({ kind: 'failed', key: 'siteIconUnreachable' })
    expect(health.store.getSnapshot()).toEqual({ available: false, checkingAll: false, entries: new Map() })

    const ops = operations()
    const detach = health.attach(ops)
    expect(health.store.getSnapshot().available).toBe(true)
    expect(ops.check).not.toHaveBeenCalled()
    expect(ops.checkAll).not.toHaveBeenCalled()
    await health.check('openai')
    expect(ops.check).toHaveBeenCalledWith('openai')
    expect(health.store.getSnapshot().entries.get('openai')?.kind).toBe('checked')
    detach()
    expect(health.store.getSnapshot()).toEqual({ available: false, checkingAll: false, entries: new Map() })
  })

  it('llm/0004 AC-14 marks a check as running and records a refused or lost call as failed', async () => {
    const health = new ProviderHealthStore()
    const answer = Promise.withResolvers<Awaited<ReturnType<HealthOperations['check']>>>()
    health.attach(operations({ check: vi.fn(() => answer.promise) }))
    const running = health.check('openai')
    expect(health.store.getSnapshot().entries.get('openai')).toEqual({ kind: 'checking' })
    answer.resolve(refused('gateway/internal'))
    await running
    expect(health.store.getSnapshot().entries.get('openai')).toEqual({ kind: 'failed' })

    health.attach(operations({ check: vi.fn(() => Promise.reject(new Error('socket closed'))) }))
    await health.check('anthropic')
    expect(health.store.getSnapshot().entries.get('anthropic')).toEqual({ kind: 'failed' })
  })

  it('drops an answer that arrives after the namespace went away', async () => {
    const health = new ProviderHealthStore()
    const answer = Promise.withResolvers<Awaited<ReturnType<HealthOperations['check']>>>()
    const all = Promise.withResolvers<Awaited<ReturnType<HealthOperations['checkAll']>>>()
    const detach = health.attach(operations({ check: vi.fn(() => answer.promise), checkAll: vi.fn(() => all.promise) }))
    const one = health.check('openai')
    const every = health.checkAll(['anthropic'])
    detach()
    // A second detach of the same binding is a no-op.
    detach()
    answer.resolve(ok(check('openai', { kind: 'auth', status: 401 })))
    all.resolve(ok([]))
    await one
    await every
    expect(health.store.getSnapshot().entries.size).toBe(0)
    expect(health.attention.getSnapshot()).toBe(false)
  })

  it('llm/0004 AC-14 checks all at once, settles each answer, and drops routes the Host does not serve', async () => {
    const health = new ProviderHealthStore()
    const all = Promise.withResolvers<Awaited<ReturnType<HealthOperations['checkAll']>>>()
    const ops = operations({ checkAll: vi.fn(() => all.promise) })
    health.attach(ops)
    const running = health.checkAll(['openai', 'gone'])
    expect(health.store.getSnapshot().checkingAll).toBe(true)
    expect(health.store.getSnapshot().entries.get('gone')).toEqual({ kind: 'checking' })
    // A second Check all while one runs asks nothing more.
    await health.checkAll(['openai'])
    expect(ops.checkAll).toHaveBeenCalledOnce()
    all.resolve(ok([check('openai', { kind: 'rate-limited' }), check('deepseek', { kind: 'unverifiable' })]))
    await running
    const entries = health.store.getSnapshot().entries
    expect(entries.get('openai')?.kind).toBe('checked')
    expect(entries.get('deepseek')?.kind).toBe('checked')
    expect(entries.has('gone')).toBe(false)
    expect(health.store.getSnapshot().checkingAll).toBe(false)
  })

  it('llm/0004 AC-14 marks every pending route failed when Check all is refused or lost', async () => {
    const health = new ProviderHealthStore()
    health.attach(operations({ checkAll: vi.fn(() => Promise.resolve(refused('gateway/internal'))) }))
    await health.checkAll(['openai'])
    expect(health.store.getSnapshot().entries.get('openai')).toEqual({ kind: 'failed' })
    health.attach(operations({ checkAll: vi.fn(() => Promise.reject(new Error('socket closed'))) }))
    await health.checkAll(['anthropic'])
    expect(health.store.getSnapshot().entries.get('anthropic')).toEqual({ kind: 'failed' })
  })

  it('AC-3 raises the attention source while a provider\'s last check was auth, and only then', async () => {
    const health = new ProviderHealthStore()
    const result: { current: ProviderCheckResult } = { current: { kind: 'auth', status: 401 } }
    health.attach(operations({ check: provider => Promise.resolve(ok(check(provider, result.current))) }))
    const seen: boolean[] = []
    health.attention.subscribe(() => { seen.push(health.attention.getSnapshot()) })
    expect(health.attention.getSnapshot()).toBe(false)
    await health.check('openai')
    expect(health.attention.getSnapshot()).toBe(true)
    result.current = { kind: 'rate-limited', retryAfterMs: 1000 }
    await health.check('openai')
    expect(health.attention.getSnapshot()).toBe(false)
    // Unchanged attention publishes nothing.
    await health.check('openai')
    expect(seen).toEqual([true, false])
  })

  it('AC-17 maps each site-icon refusal to its copy and a lost call to unreachable', async () => {
    const health = new ProviderHealthStore()
    const answers: Record<string, string> = {
      'provider-icon/not-found': 'siteIconNotFound',
      'provider-icon/unsupported': 'siteIconUnsupported',
      'provider-icon/too-large': 'siteIconTooLarge',
      'provider-icon/unreachable': 'siteIconUnreachable',
      'gateway/internal': 'siteIconUnreachable',
    }
    for (const [code, key] of Object.entries(answers)) {
      health.attach(operations({ siteIcon: vi.fn(() => Promise.resolve(refused(code))) }))
      expect(await health.siteIcon('openai')).toEqual({ kind: 'failed', key })
    }
    health.attach(operations({ siteIcon: vi.fn(() => Promise.reject(new Error('socket closed'))) }))
    expect(await health.siteIcon('openai')).toEqual({ kind: 'failed', key: 'siteIconUnreachable' })
    health.attach(operations())
    expect(await health.siteIcon('openai')).toEqual({ kind: 'icon', icon: 'data:image/png;base64,AA==' })
  })
})
