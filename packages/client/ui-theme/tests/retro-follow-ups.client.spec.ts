/** Retro follow-up surfaces painted in other packages' sheets (specs/client/0006 AC-11). */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const sheet = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

describe('retro follow-up sheets', () => {
  it('AC-11 frames turn errors as a toned panel with a painted bracketed code', () => {
    const css = sheet('ui-chat/src/client/chat/MessageItem.module.css')
    expect(css).toContain('border-left: 2px solid var(--turn-tone);')
    expect(css).toContain(".turnErrorRow[data-tone='warn']")
    expect(css).toContain(".turnErrorCode::before { content: '['; }")
  })

  it('AC-11 draws subcall branches per child so the last one closes the rail', () => {
    const css = sheet('ui-tool/src/client/tool/ToolCallTree.module.css')
    expect(css).toContain('.subCalls > :last-child::before')
    expect(css).not.toMatch(/\.subCalls \{[^}]*border-left/)
  })

  it('AC-11 gives both composer trigger menus the signal rule and bracketed group titles', () => {
    for (const path of ['ui-input-trigger/src/client/MenuView.module.css', 'ui-commands/src/client/PopupSelectView.module.css']) {
      expect(sheet(path)).toContain('background: var(--dsw-alias-brand-marker);')
    }
    expect(sheet('ui-input-trigger/src/client/MenuView.module.css')).toContain("content: '[ ';")
  })

  // MenuView's overflow fade and the context panel's blur are the shared menu
  // material (menu-surfaces spec), not this change.
  it('AC-11 keeps the follow-up sheets free of gradients, blur and glow', () => {
    for (const path of [
      'ui-chat/src/client/chat/MessageItem.module.css',
      'ui-tool/src/client/tool/ToolCallTree.module.css',
      'ui-approval/src/client/ApprovalPanel.module.css',
    ]) expect(sheet(path), path).not.toMatch(/gradient\(|blur\(|backdrop-filter/)
  })
})
