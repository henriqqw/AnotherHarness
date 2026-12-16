// @vitest-environment jsdom
/** The sticky Discard/Save footer of a multi-field form (spec client/0004 AC-9). */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { UnsavedChangesFooter } from '../src/index.ts'

afterEach(cleanup)

interface Stored { name: string; url: string }

/** A two-field form over stored values, the way a provider form uses the footer. */
function Form({ stored, write, report }: { stored: Stored; write: (value: Stored) => void; report: (unsaved: boolean) => void }) {
  const [draft, setDraft] = useState(stored)
  const unsaved = draft.name !== stored.name || draft.url !== stored.url
  return (
    <div>
      <input aria-label="Name" value={draft.name} onChange={(event) => { setDraft({ ...draft, name: event.target.value }) }} />
      <input aria-label="URL" value={draft.url} onChange={(event) => { setDraft({ ...draft, url: event.target.value }) }} />
      <UnsavedChangesFooter
        unsaved={unsaved}
        message="Unsaved changes"
        discardLabel="Discard"
        saveLabel="Save"
        onDiscard={() => { setDraft(stored) }}
        onSave={() => { write(draft) }}
        onUnsavedChange={report}
      />
    </div>
  )
}

describe('UnsavedChangesFooter', () => {
  it('AC-9 appears only with changes, saves the form once, and reports the unsaved state', () => {
    const write = vi.fn()
    const report = vi.fn()
    const stored = { name: 'Local', url: 'http://127.0.0.1:1' }
    const view = render(<Form stored={stored} write={write} report={report} />)
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull()
    expect(report).toHaveBeenLastCalledWith(false)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Lab' } })
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://127.0.0.1:2' } })
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toBeTruthy()
    expect(report).toHaveBeenLastCalledWith(true)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(write).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledWith({ name: 'Lab', url: 'http://127.0.0.1:2' })
    view.rerender(<Form stored={{ name: 'Lab', url: 'http://127.0.0.1:2' }} write={write} report={report} />)
    view.unmount()
    expect(report).toHaveBeenLastCalledWith(false)
  })

  it('AC-9 Discard restores the stored values without writing', () => {
    const write = vi.fn()
    const report = vi.fn()
    render(<Form stored={{ name: 'Local', url: 'u' }} write={write} report={report} />)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Other' } })
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Local')
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull()
    expect(report).toHaveBeenLastCalledWith(false)
    expect(write).not.toHaveBeenCalled()
  })

  it('AC-9 holds both actions while saving and Save while the form is invalid', () => {
    const props = { unsaved: true, message: 'm', discardLabel: 'Discard', saveLabel: 'Save', onDiscard: vi.fn(), onSave: vi.fn() }
    const view = render(<UnsavedChangesFooter {...props} saving />)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Discard' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true)
    view.rerender(<UnsavedChangesFooter {...props} saveDisabled />)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Discard' }).disabled).toBe(false)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true)
  })

  it('AC-9 sticks to the bottom of the Settings scroll area', () => {
    const css = readFileSync(resolve('packages/client/ui-primitives/src/settings-page/UnsavedChangesFooter.module.css'), 'utf8')
    expect(css).toMatch(/\.footer \{[^}]*position: sticky;[^}]*bottom: 0;/)
  })
})
