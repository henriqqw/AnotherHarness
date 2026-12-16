/**
 * Browser half: register the code editor as a document preview renderer.
 *
 * Source and text files open in the editor by default (the `extension` band
 * outranks the read-only code preview, which stays in the viewer menu as
 * **Code**). Files with a rendered view, such as Markdown, HTML, or CSV, keep
 * that view as the default and offer the editor beside it. The editor starts
 * read-only until the user presses Edit. Every import from another client
 * plugin is a type.
 *
 * The right sidebar's own tabs, splits, and fullscreen mode are the editor
 * area: each open file is a tab. Closing a tab with unsaved changes asks
 * first through a dialog in the shell overlay, and tabs follow renames and
 * deletes from the Files tree.
 */
import type { Context as ClientContext } from '@squidharness/cordis'
import type {} from '@squidharness/squid-api-remotes/client'
import type {} from '@squidharness/squid-api-workspace-files/remote'
import type {} from '@squidharness/squid-api-gateway/client'
import type {} from '@squidharness/squid-client-locale/client'
import type {} from '@squidharness/squid-client-ui-renderer/client'
import type {} from '@squidharness/squid-client-ui-sidebar-documentpreview/client'
import type {} from '@squidharness/squid-client-ui-sidebar-files/client'
import type {} from '@squidharness/squid-client-ui-sidebar-right/client'
import type {} from '@squidharness/squid-client-ui-layout/client'
import type { TabId } from '@squidharness/squid-client-ui-dockkit'
import type { SessionId } from '@squidharness/squid-session/types'
import { CODE_HIGHLIGHT_EXTENSIONS } from '@squidharness/squid-client-ui-primitives'
import { createCloseFlow } from './close-prompt.ts'
import { ClosePrompt, type ClosePromptInjected } from './ClosePrompt.tsx'
import { DraftStore } from './drafts.ts'
import { createEditorFiles } from './files.ts'
import { followMove } from './follow-moves.ts'
import type { EditorBodyInjected } from './EditorBody.tsx'
import { LazyEditorBody } from './LazyEditorBody.tsx'
import { en, NS, zh } from './locales.ts'

export type { CodeEditorKey } from './locales.ts'
export type { EditorBodyInjected, EditorBodyProps } from './EditorBody.tsx'
export type { DraftConflict, DiskChangeOutcome, EditorViewState, FileDraft } from './drafts.ts'
export type { EditorFiles, EditorNavigation, EditorReadResult, EditorRemote, EditorSaveResult } from './files.ts'
export type {
  EditorCursorInfo, EditorNavigationHooks, EditorPosition, EditorViewSnapshot, FileEditor, FileEditorOptions,
} from './file-editor.ts'
export type { EditorTarget } from './navigation.ts'
export type { CloseChoice, CloseFlow, ClosePromptState, CloseRequest, GuardedTab } from './close-prompt.ts'
export type { ClosePromptInjected, ClosePromptProps } from './ClosePrompt.tsx'
export type { MoveEffects, OpenTab } from './follow-moves.ts'
export type { EditorLanguage } from './languages.ts'
export type { EditableText, LineEnding } from './text-codec.ts'

/** Identity of the default editor renderer for source and text files. */
export const CODE_EDITOR_ID = '@squidharness/squid-client-ui-code-editor'
/** Identity of the editor offered beside a rendered view. */
export const CODE_EDITOR_ALT_ID = '@squidharness/squid-client-ui-code-editor/alternative'

/** Suffixes whose rendered view stays the default; the editor is offered beside it. */
export const RENDERED_SUFFIXES: readonly string[] = ['md', 'markdown', 'mdx', 'html', 'htm', 'xhtml', 'csv', 'ipynb', 'svg']

/** Suffixes that open in the editor by default. */
export const EDITOR_SUFFIXES: readonly string[] = [...new Set([
  ...CODE_HIGHLIGHT_EXTENSIONS.filter(suffix => !RENDERED_SUFFIXES.includes(suffix)),
  'txt', 'text', 'gitignore', 'dockerignore', 'editorconfig', 'npmrc', 'nvmrc', 'lock',
])]

/** The right-sidebar tab kind that file previews open as. */
export const DOCUMENT_TAB_KIND = 'text'

/** Required services: slots, copy, the document preview registry, the right sidebar, and the workspace Remote. */
export const inject = ['slots', 'locale', 'documentPreviews', 'sidebarRight', 'remote', 'remote.workspaceFiles']

/**
 * Client plugin body.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  const drafts = new DraftStore()
  const files = createEditorFiles(ctx.remote)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-code-editor: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.documentPreviews.register({
    id: CODE_EDITOR_ID, extensions: EDITOR_SUFFIXES, priority: 'extension', title: () => t('title'), loading: 'renderer', wrap: true,
  }), 'ui-code-editor: source files')
  // Same band as the rendered viewers and registered after them: they stay the default.
  ctx.effect(() => ctx.documentPreviews.register({
    id: CODE_EDITOR_ALT_ID, extensions: RENDERED_SUFFIXES, priority: 'builtin', title: () => t('title'), loading: 'renderer', wrap: true,
  }), 'ui-code-editor: rendered files')
  const sidebar = ctx.sidebarRight
  const close = (sessionId: string, tabId: string): void => { sidebar.closeIn(sessionId as SessionId, tabId as TabId) }
  const flow = createCloseFlow(drafts, files, close)
  ctx.effect(() => sidebar.registerCloseGuard(DOCUMENT_TAB_KIND, flow.guard), 'ui-code-editor: close guard')
  const promptInjected = (): ClosePromptInjected => ({ flow })
  ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register(
    { name: 'shell.overlay', id: 'codeEditor.close-prompt', locale: NS, inject: promptInjected }, ClosePrompt,
  )), 'ui-code-editor: close prompt')
  ctx.effect(() => ctx.on('workspace-file/moved', (sessionId, from, to) => {
    followMove(drafts, {
      tabs: () => sidebar.openTabs.getSnapshot(),
      close,
      replace: (address, tabId) => { sidebar.openResource(address, { replaceTab: tabId as TabId }) },
    }, sessionId, from, to)
  }), 'ui-code-editor: follow moves')
  const openAt: EditorBodyInjected['openAt'] = (target) => {
    drafts.setView(target.address, { kind: 'reveal', line: target.line, column: target.column })
    sidebar.openResource(target.address)
  }
  const inject = (): EditorBodyInjected => ({ drafts, files, openAt })
  for (const key of [CODE_EDITOR_ID, CODE_EDITOR_ALT_ID]) {
    ctx.effect(() => ctx.slots.inject('sidebar.right.tab.document', () => ctx.slots.register(
      { name: 'sidebar.right.tab.document', key, locale: NS, inject }, LazyEditorBody,
    )), `ui-code-editor: body ${key}`)
  }
  // Leaving the page with unsaved drafts asks first, like VS Code.
  // Browsers show their own wording; preventDefault alone asks for confirmation.
  const beforeUnload = (event: BeforeUnloadEvent): void => {
    if (drafts.dirty().length > 0) event.preventDefault()
  }
  ctx.effect(() => {
    globalThis.addEventListener('beforeunload', beforeUnload)
    return () => { globalThis.removeEventListener('beforeunload', beforeUnload) }
  }, 'ui-code-editor: unsaved guard')
}
