// @vitest-environment jsdom
/**
 * specs/workspace/0007 AC-7, and the view half of AC-8: Generate Commit
 * Message streams the Session model's message into the commit box, names the
 * model in its tooltip, turns into Stop while it runs and stops the request,
 * never commits, is disabled with nothing staged or no model, says when only
 * part of the diff was sent, and keeps the user's draft when it fails first.
 */
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ScmMessageChunk } from '@squidharness/squid-api-source-control/types'
import { en } from '../src/client/locales.ts'
import { draftOf } from '../src/client/view-state.ts'
import { abortMounts, mount, REPOSITORY, ROOT, settle, streamOf } from './harness.tsx'

afterEach(() => {
  cleanup()
  abortMounts()
  draftOf(ROOT).set('')
})

const box = (): HTMLTextAreaElement => screen.getByRole<HTMLTextAreaElement>('textbox', { name: en['commit.label'] })
const generateButton = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>('button', { name: en['message.generate'] })

async function press(element: HTMLElement): Promise<void> {
  await act(async () => { fireEvent.click(element) })
  await settle()
}

/** A message that sends one piece, then waits for Stop. */
function untilStopped(signal: AbortSignal): AsyncIterable<ScmMessageChunk> {
  return (async function* () {
    yield { kind: 'start', provider: 'fixture', model: 'fixture-model', truncated: false }
    yield { kind: 'text', text: 'Partial mess' }
    await new Promise<void>((resolve) => {
      if (signal.aborted) resolve()
      signal.addEventListener('abort', () => { resolve() }, { once: true })
    })
    yield { kind: 'failed', message: 'aborted' }
  })()
}

describe('generated commit message (AC-7)', () => {
  it('streams the message into the box, names the model, and commits nothing', async () => {
    const { operations, generations } = mount({ generate: () => streamOf('\nAdd the parser', '\n\nIt reads diff3 markers.\n') })
    await settle()
    expect(generateButton().title).toBe('Generate a commit message from the staged changes with fixture/fixture-model')
    await press(generateButton())
    expect(generations).toHaveLength(1)
    expect(box().value).toBe('Add the parser\n\nIt reads diff3 markers.')
    expect(operations).toEqual([])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('turns into Stop while the message streams in, and Stop ends the request', async () => {
    const { operations, generations } = mount({ generate: untilStopped })
    await settle()
    await press(generateButton())
    expect(box().value).toBe('Partial mess')
    expect(box().readOnly).toBe(true)
    expect((document.querySelector<HTMLButtonElement>('[data-scm-primary]'))?.disabled).toBe(true)
    await press(screen.getByRole('button', { name: en['message.stop'] }))
    expect(generations[0]?.aborted).toBe(true)
    expect(generateButton().disabled).toBe(false)
    expect(box().value).toBe('Partial mess')
    expect(box().readOnly).toBe(false)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(operations).toEqual([])
  })

  it('is disabled with nothing staged, or before the Session has a model', async () => {
    mount({ snapshot: { ...REPOSITORY, groups: { ...REPOSITORY.groups, index: [] } } })
    await settle()
    expect(generateButton().disabled).toBe(true)
    expect(generateButton().title).toBe(en['message.nothingStaged'])
    cleanup()
    mount({ model: { kind: 'unavailable' } })
    await settle()
    expect(generateButton().disabled).toBe(true)
    expect(generateButton().title).toBe(en['message.noModel'])
  })

  it('says when only part of the diff was sent (AC-8)', async () => {
    mount({
      generate: () => (async function* (): AsyncIterable<ScmMessageChunk> {
        yield { kind: 'start', provider: 'fixture', model: 'fixture-model', truncated: true }
        yield { kind: 'text', text: 'Rework the store' }
        yield { kind: 'done' }
      })(),
    })
    await settle()
    await press(generateButton())
    expect(screen.getByText(en['message.truncated'])).toBeTruthy()
    expect(box().value).toBe('Rework the store')
  })

  it('keeps the user\'s draft when the model fails before any text', async () => {
    draftOf(ROOT).set('my own words')
    mount({ generate: () => (async function* (): AsyncIterable<ScmMessageChunk> { yield { kind: 'failed', message: 'provider down' } })() })
    await settle()
    await press(generateButton())
    expect(screen.getByRole('alert').textContent).toBe('Could not generate a commit message: provider down')
    expect(box().value).toBe('my own words')
  })
})
