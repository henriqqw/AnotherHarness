// @vitest-environment jsdom
/**
 * specs/workspace/0006 AC-8: Ctrl/Cmd+Enter in the commit box commits the
 * message and clears the box; with nothing staged it asks whether to stage
 * all and commit. Also AC-5's prompt (an untrusted workspace asks for trust
 * first) and AC-10's follow-ups (Pull on a rejected push, Connectors on an
 * authentication failure, no force option).
 */
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { en } from '../src/client/locales.ts'
import { draftOf } from '../src/client/view-state.ts'
import { abortMounts, mount, REPOSITORY, ROOT, settle } from './harness.tsx'

afterEach(() => {
  cleanup()
  abortMounts()
  draftOf(ROOT).set('')
})

function messageBox(): HTMLTextAreaElement {
  const box = document.querySelector<HTMLTextAreaElement>('[data-scm-commit-message]')
  if (box === null) throw new Error('no commit box')
  return box
}

describe('commit box (AC-8)', () => {
  it('commits the staged changes on Ctrl+Enter and clears the box', async () => {
    const { operations } = mount()
    await settle()
    fireEvent.change(messageBox(), { target: { value: 'Fix the parser' } })
    fireEvent.keyDown(messageBox(), { key: 'Enter', ctrlKey: true })
    await settle()
    expect(operations).toEqual([{ kind: 'commit', input: { message: 'Fix the parser' } }])
    expect(messageBox().value).toBe('')
  })

  it('names the branch in its placeholder and keeps the draft across mounts', async () => {
    mount()
    await settle()
    expect(messageBox().placeholder).toBe('Message (Ctrl+Enter to commit on "main")')
    fireEvent.change(messageBox(), { target: { value: 'Draft' } })
    cleanup()
    mount()
    await settle()
    expect(messageBox().value).toBe('Draft')
  })

  it('asks to stage all and commit when nothing is staged, then stages before committing', async () => {
    const { operations } = mount({ snapshot: { ...REPOSITORY, groups: { ...REPOSITORY.groups, index: [] } } })
    await settle()
    fireEvent.change(messageBox(), { target: { value: 'All of it' } })
    fireEvent.keyDown(messageBox(), { key: 'Enter', metaKey: true })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(en['stageAll.description'])).toBeTruthy()
    expect(operations).toEqual([])
    fireEvent.click(within(dialog).getByRole('button', { name: en['stageAll.confirm'] }))
    await settle()
    expect(operations).toEqual([
      { kind: 'stage', paths: [{ path: 'src/b.ts' }, { path: 'notes.txt' }] },
      { kind: 'commit', input: { message: 'All of it' } },
    ])
  })

  it('refuses an empty message without calling the Host', async () => {
    const { operations } = mount()
    await settle()
    fireEvent.keyDown(messageBox(), { key: 'Enter', ctrlKey: true })
    await settle()
    expect(operations).toEqual([])
    expect(screen.getByRole('alert').textContent).toContain(en['commit.emptyMessage'])
  })
})

describe('trust prompt (AC-5)', () => {
  it('asks for trust before staging in an untrusted workspace, then trusts and stages', async () => {
    const { operations } = mount({ snapshot: { ...REPOSITORY, trusted: false } })
    await settle()
    const row = screen.getByRole('treeitem', { name: 'src/b.ts, Modified, Changes' })
    row.focus()
    fireEvent.keyDown(row, { key: ' ' })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(en['trust.title'])).toBeTruthy()
    expect(operations).toEqual([])
    fireEvent.click(within(dialog).getByRole('button', { name: en['trust.confirm'] }))
    await settle()
    expect(operations).toEqual([{ kind: 'trust' }, { kind: 'stage', paths: [{ path: 'src/b.ts' }] }])
  })

  it('asks again when the Host refuses with scm/untrusted, and runs the refused operation after Trust', async () => {
    let refused = false
    const { operations } = mount({
      answer: (operation) => {
        if (operation.kind !== 'stage' || refused) return { ok: true }
        refused = true
        return { ok: false, code: 'scm/untrusted', message: '' }
      },
    })
    await settle()
    const row = screen.getByRole('treeitem', { name: 'src/b.ts, Modified, Changes' })
    row.focus()
    fireEvent.keyDown(row, { key: ' ' })
    await settle()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en['trust.confirm'] }))
    await settle()
    expect(operations.map(operation => operation.kind)).toEqual(['stage', 'trust', 'stage'])
  })
})

describe('remote failures (AC-10)', () => {
  it('offers Pull and no force option when a push is rejected', async () => {
    const { operations } = mount({
      snapshot: {
        ...REPOSITORY,
        groups: { merge: [], index: [], workingTree: [] },
        head: { kind: 'branch', name: 'main', upstream: 'origin/main', ahead: 1, behind: 0 },
      },
      answer: operation => operation.kind === 'sync'
        ? { ok: false, code: 'scm/push-rejected', message: '! [rejected] main -> main' }
        : { ok: true },
    })
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Sync Changes ↓0 ↑1' }))
    await settle()
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain(en['error.scm/push-rejected'])
    expect(alert.textContent?.toLowerCase()).not.toContain('force')
    fireEvent.click(within(alert).getByRole('button', { name: en['error.pull'] }))
    await settle()
    expect(operations.map(operation => operation.kind)).toEqual(['sync', 'pull'])
  })

  it('links an authentication failure to Settings → Connectors', async () => {
    const { openConnectors } = mount({ answer: () => ({ ok: false, code: 'scm/auth-failed', message: 'Authentication failed' }) })
    await settle()
    fireEvent.click(screen.getByRole('button', { name: en['menu.more'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: en['menu.fetch'] }))
    await settle()
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain(en['error.scm/auth-failed'])
    fireEvent.click(within(alert).getByRole('button', { name: en['error.connectors'] }))
    expect(openConnectors).toHaveBeenCalledOnce()
  })
})
