// @vitest-environment jsdom
/** The failure-row action applies the Host's rule, schedules only on a click, and cancels a pending resume. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { bindSnapshotSelector, makeTranslate } from '@squidharness/squid-client-test-runtime'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import type { ConfigFormSnapshot } from '@squidharness/squid-client-ui-settings/client'
import { LimitResumeId } from '@squidharness/squid-llm-limit-resume/client'
import type { LimitResumeMode, LlmLimitResumeView } from '@squidharness/squid-llm-limit-resume/client'
import { AUTO_GRACE_MS, ResumeAction } from '../src/client/ResumeAction.tsx'
import type { LimitResumeConfig } from '../src/client/mode-preference.ts'
import { en } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const NOW = Date.parse('2026-12-14T12:00:00.000Z')
const RESET = NOW + 90_000

/** A Session whose latest turn, 3, ended with a rate limit that resets in 90 seconds. */
function failedView(change: Partial<LlmLimitResumeView> = {}): LlmLimitResumeView {
  return {
    topLevel: true, latestTurn: 3, failure: { turn: 3, time: NOW, code: 'RATE_LIMIT', delayMs: 90_000 },
    pending: null, resumedTurn: 0, consecutive: 0, ...change,
  }
}

/** The English copy with its placeholders filled. */
const translate = makeTranslate(en)

/** A stable stand-in for the row's formatter, so assertions name the instant. */
const formatTime = (at: number): string => `@${new Date(at).toISOString()}`

/** The props the row reads; the Session and global seats it never touches stay out of the fixture. */
type ReadProps = Pick<ComponentProps<typeof ResumeAction>,
  'node' | 'latest' | 'formatTime' | 'useProjection' | 'useLimits' | 'schedule' | 'cancel' | 't'>

/** `view: null` stands for a projection that has not arrived; a default parameter would replace `undefined`. */
function fixture(mode: LimitResumeMode, view: LlmLimitResumeView | null = failedView(), options: {
  latest?: boolean
  status?: 'ready' | 'loading'
} = {}) {
  const limits = createSnapshotStore<ConfigFormSnapshot<LimitResumeConfig>>({
    status: options.status ?? 'ready',
    value: { mode, codes: ['RATE_LIMIT', 'QUOTA', 'ACCOUNT_QUOTA'], maxDelayMs: 86_400_000, maxConsecutiveResumes: 3 },
    base: {}, user: {}, revision: 1, writable: true, mode: 'host',
  })
  const schedule = vi.fn(async (_turn: number): Promise<unknown> => ({ resumeId: LimitResumeId('resume-1'), at: RESET }))
  const cancel = vi.fn(async (_resumeId: string): Promise<unknown> => ({ cancelled: true }))
  const read: ReadProps = {
    node: { kind: 'turn-error', seq: 9, time: NOW, turn: 3, step: 0, message: '', code: 'RATE_LIMIT', resetAt: RESET },
    latest: options.latest ?? true,
    formatTime,
    useProjection: (key: string) => key === 'llmLimitResume' ? view ?? undefined : undefined,
    useLimits: bindSnapshotSelector(limits),
    schedule,
    cancel,
    t: translate,
  }
  return { props: read as ComponentProps<typeof ResumeAction>, schedule, cancel }
}

const resumeButton = () => screen.queryByRole('button', { name: `Resume at ${formatTime(RESET)}` })

describe('mode', () => {
  it('AC-11: mode off shows no button and schedules nothing', () => {
    const { props, schedule } = fixture('off')
    const { container } = render(<ResumeAction {...props} />)
    expect(container.textContent).toBe('')
    expect(screen.queryByRole('button')).toBeNull()
    expect(schedule).not.toHaveBeenCalled()
  })

  it('AC-11: mode ask offers the reset time and schedules the failed turn only on a click', async () => {
    const { props, schedule } = fixture('ask')
    render(<ResumeAction {...props} />)
    expect(schedule).not.toHaveBeenCalled()
    fireEvent.click(resumeButton()!)
    expect(schedule).toHaveBeenCalledExactlyOnceWith(3)
    expect(resumeButton()!.hasAttribute('disabled')).toBe(true)
    await act(async () => { await Promise.resolve() })
    expect(resumeButton()!.hasAttribute('disabled')).toBe(false)
  })

  it('in auto mode waits for the Host to schedule, then offers the click', () => {
    vi.useFakeTimers()
    const { props } = fixture('auto')
    render(<ResumeAction {...props} />)
    expect(resumeButton()).toBeNull()
    act(() => { vi.advanceTimersByTime(AUTO_GRACE_MS - 1) })
    expect(resumeButton()).toBeNull()
    act(() => { vi.advanceTimersByTime(1) })
    expect(resumeButton()).not.toBeNull()
  })

  it.each([
    ['the consecutive cap is reached', { consecutive: 3 }],
    ['the turn already received a resume that was cancelled', { resumedTurn: 3 }],
  ])('in auto mode offers the click at once when %s', (_name, change) => {
    const { props } = fixture('auto', failedView(change))
    render(<ResumeAction {...props} />)
    expect(resumeButton()).not.toBeNull()
  })
})

describe('pending resume', () => {
  it('AC-8: shows the scheduled time, and Cancel cancels that resume', async () => {
    const pending = { resumeId: LimitResumeId('resume-1'), turn: 3, at: RESET + 1000 }
    const { props, cancel, schedule } = fixture('ask', failedView({ pending, resumedTurn: 3, consecutive: 1 }))
    render(<ResumeAction {...props} />)
    expect(screen.getByText(`Resume scheduled for ${formatTime(RESET + 1000)}`)).toBeTruthy()
    expect(resumeButton()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en.cancel }))
    expect(cancel).toHaveBeenCalledExactlyOnceWith('resume-1')
    expect(schedule).not.toHaveBeenCalled()
    await act(async () => { await Promise.resolve() })
  })

  it('shows the pending resume in every mode, so it can be cancelled after a switch to off', () => {
    const pending = { resumeId: LimitResumeId('resume-1'), turn: 3, at: RESET }
    const { props } = fixture('off', failedView({ pending }))
    render(<ResumeAction {...props} />)
    expect(screen.getByRole('button', { name: en.cancel })).toBeTruthy()
  })
})

describe('failures and unknown state', () => {
  it('reports a failed schedule and keeps the button', async () => {
    const { props, schedule } = fixture('ask')
    schedule.mockRejectedValueOnce(new Error('offline'))
    render(<ResumeAction {...props} />)
    fireEvent.click(resumeButton()!)
    expect((await screen.findByRole('alert')).textContent).toBe(en.scheduleFailed)
    expect(resumeButton()!.hasAttribute('disabled')).toBe(false)
  })

  it('reports a failed cancel and keeps Cancel', async () => {
    const pending = { resumeId: LimitResumeId('resume-1'), turn: 3, at: RESET }
    const { props, cancel } = fixture('ask', failedView({ pending }))
    cancel.mockRejectedValueOnce(new Error('offline'))
    render(<ResumeAction {...props} />)
    fireEvent.click(screen.getByRole('button', { name: en.cancel }))
    expect((await screen.findByRole('alert')).textContent).toBe(en.cancelFailed)
  })

  it.each([
    ['the turn is not the latest', fixture('ask', failedView(), { latest: false })],
    ['the view has not arrived', fixture('ask', null)],
    ['the settings are loading', fixture('ask', failedView(), { status: 'loading' })],
    ['the failure has no reset time', fixture('ask', failedView({ failure: { turn: 3, time: NOW, code: 'QUOTA' } }))],
  ])('shows nothing while %s', (_name, { props }) => {
    const { container } = render(<ResumeAction {...props} />)
    expect(container.textContent).toBe('')
  })
})
