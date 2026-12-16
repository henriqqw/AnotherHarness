/** Workspace command registration and browser-owned opening requests. */
import type { Context } from '@squidharness/cordis'
import type { SessionForkError } from '@squidharness/squid-api-session-controller/client'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import type { ShortcutCommand, ShortcutCommandId } from '@squidharness/squid-client-shortcuts/client'
import type { SnapshotStore } from '@squidharness/squid-client-store'
import type { SessionId } from '@squidharness/squid-session/types'
import type { UiWorkspace } from './navigation.ts'

/** Transient requests consumed by the existing workspace browser. */
export interface WorkspaceShortcutState {
  readonly searchRequest: number
  readonly addRequested: boolean
  readonly directoryBusy: boolean
  readonly renameTarget: { readonly sessionId: SessionId; readonly currentTitle: string } | null
  readonly forkError: { readonly reason: 'unavailable' | 'failed'; readonly seq: number } | null
}

interface WorkspaceShortcutControls {
  state: SnapshotStore<WorkspaceShortcutState>
  search: () => void
  add: () => void
  closeAdd: () => void
  directoryBusy: (busy: boolean) => void
  rename: (sessionId: SessionId, currentTitle: string) => void
  closeRename: () => void
  forkFailed: (reason: 'unavailable' | 'failed') => void
  dismissForkError: () => void
}

/**
 * Create the private browser request source shared by commands and controls.
 * @returns observable state and its complete mutation callbacks.
 */
export function createWorkspaceShortcutControls(): WorkspaceShortcutControls {
  const state = createSnapshotStore<WorkspaceShortcutState>({
    searchRequest: 0, addRequested: false, directoryBusy: false, renameTarget: null, forkError: null,
  })
  let forkErrorSeq = 0
  return {
    state,
    search: () => { state.set({ ...state.getSnapshot(), searchRequest: state.getSnapshot().searchRequest + 1 }) },
    add: () => { state.set(state.getSnapshot().directoryBusy ? state.getSnapshot() : { ...state.getSnapshot(), addRequested: true }) },
    closeAdd: () => { state.set({ ...state.getSnapshot(), addRequested: false }) },
    directoryBusy: (busy: boolean) => { state.set({ ...state.getSnapshot(), directoryBusy: busy }) },
    rename: (sessionId: SessionId, currentTitle: string) => {
      state.set({ ...state.getSnapshot(), renameTarget: { sessionId, currentTitle } })
    },
    closeRename: () => { state.set({ ...state.getSnapshot(), renameTarget: null }) },
    forkFailed: (reason) => {
      forkErrorSeq += 1
      state.set({ ...state.getSnapshot(), forkError: { reason, seq: forkErrorSeq } })
    },
    dismissForkError: () => { state.set({ ...state.getSnapshot(), forkError: null }) },
  }
}

/**
 * Register navigation commands against the existing workspace owner.
 * Rename requires a nonblank main Conversation with no modal obscuring it.
 * @param ctx - plugin context with the shortcut, locale, and model services.
 * @param navigation - session creation and forking from the pointer controls' navigation service.
 * @param controls - browser-owned opening requests.
 * @param archiveSession - shared archive action, including running-work confirmation and notices.
 * @param togglePalette - opens or closes the command palette; without it `palette.open` is not registered.
 */
export function installWorkspaceShortcuts(
  ctx: Context,
  navigation: Pick<UiWorkspace, 'startSession' | 'forkSession' | 'tabs' | 'closeTab' | 'reopenClosedTab' | 'openSession' | 'split'>,
  controls: ReturnType<typeof createWorkspaceShortcutControls>,
  archiveSession: (sessionId: SessionId) => void,
  togglePalette?: () => void,
): void {
  const t = ctx.locale.bind('workspace')
  // With a split (specs/client/0011, specs/client/0014) the focused pane's Session is the target.
  const current = () => {
    const { byId } = ctx.sessions.list.getSnapshot()
    const split = navigation.split.getSnapshot()
    const focused = split.focused > 0 ? split.references[split.focused - 1] : undefined
    if (focused !== undefined) return byId[focused.sessionId]
    return Object.values(byId).find(row => (row.retainedBy.mainView ?? 0) > 0)
  }
  const addReason = () => ctx.slots.entries('sidebar.workspaces.directoryFlow').length === 0
    ? t('shortcut.noPicker')
    : controls.state.getSnapshot().directoryBusy ? t('shortcut.directoryBusy') : null
  const register = (id: string, label: () => string, aliases: string[], code: string,
    modifiers: ('primary' | 'alt' | 'shift')[], webModifiers: ('primary' | 'alt' | 'shift')[], resolve: ShortcutCommand['resolve'],
    linux: { code: string; modifiers: ('primary' | 'alt' | 'shift')[] } = { code, modifiers }): void => {
    ctx.effect(() => ctx.shortcuts.register({
      id: id as ShortcutCommandId, label, aliases, defaults: {
        'desktop:macos': { code, modifiers }, 'desktop:windows': { code, modifiers }, 'desktop:linux': linux,
        'web:macos': { code, modifiers: webModifiers }, 'web:windows': { code, modifiers: webModifiers },
      },
      regions: ['page', 'editable'], modals: [], resolve,
    }), `ui-workspace: ${id}`)
  }
  register('session.new', () => t('session.new'), ['new session', 'new chat'], 'KeyN', ['primary'], ['primary', 'alt'],
    () => ({ status: 'handled', run: () => { navigation.startSession() } }))
  register('session.search', () => t('search.sessions.aria'), ['search sessions'], 'KeyK', ['primary'], ['primary', 'alt'],
    () => ({ status: 'handled', run: controls.search }))
  register('workspace.add', () => t('workspace.add'), ['add workspace', 'open folder'], 'KeyO', ['primary'], ['primary', 'alt'],
    () => {
      const reason = addReason()
      return reason === null ? { status: 'handled', run: controls.add } : { status: 'blocked', reason }
    })
  register('session.rename', () => t('rename.session.title'), ['rename session'], 'KeyG', ['primary', 'alt'], ['primary', 'alt'], (context) => {
    const target = current()
    return target === undefined || target.blank || context.modal !== null || ctx.layout.panelInfo.getSnapshot().activePanelId !== null
      ? { status: 'blocked', reason: t('shortcut.noSession') }
      : { status: 'handled', run: () => { controls.rename(target.id, target.title?.trim() ?? '') } }
  })
  register('session.fork', () => t('menu.fork'), ['fork session'], 'KeyF', ['primary', 'alt'], ['primary', 'shift'], () => {
    const target = current()
    if (target === undefined) return { status: 'blocked', reason: t('shortcut.noSession') }
    if (target.blank) return { status: 'blocked', reason: t('shortcut.noCompletedTurn') }
    return { status: 'handled', run: () => {
      // The main view owns history opening for this target.
      void navigation.forkSession(target.id).catch((error: unknown) => {
        // Client plugin bundles do not share error-class identity.
        const unavailable = error instanceof Error && error.name === 'SessionForkError'
          && (error as SessionForkError).rpcError.code === 'session/fork-unavailable'
        controls.forkFailed(unavailable ? 'unavailable' : 'failed')
        if (!unavailable) console.warn('session fork rejected:', error)
      })
    } }
  })
  register('session.archive', () => t('menu.archiveSession'), ['archive session'], 'KeyA', ['primary', 'shift'], ['primary', 'alt'], () => {
    const target = current()
    return target === undefined ? { status: 'blocked', reason: t('shortcut.noSession') }
      : { status: 'handled', run: () => {
        archiveSession(target.id)
      } }
  })
  // Open Session tabs (specs/client/0013). Web takes Alt variants: the browser
  // owns Ctrl+W, Ctrl+Tab and Ctrl+1..9 for its own tabs.
  const activeTab = (): SessionId | undefined => {
    const id = current()?.id
    return id !== undefined && navigation.tabs.getSnapshot().ids.includes(id) ? id : undefined
  }
  const step = (delta: number): ShortcutCommand['resolve'] => () => {
    const { ids } = navigation.tabs.getSnapshot()
    const active = activeTab()
    const index = active === undefined ? 0 : ids.indexOf(active)
    const target = ids.length < 2 ? undefined : ids[(index + delta + ids.length) % ids.length]
    return target === undefined
      ? { status: 'blocked', reason: t('shortcut.noSession') }
      : { status: 'handled', run: () => { navigation.openSession(target) } }
  }
  // Linux desktops reserve Tab chords; they take Ctrl+Shift+] and Ctrl+Shift+[.
  register('tab.next', () => t('tabs.next'), ['next tab'], 'Tab', ['primary'], ['primary', 'alt'], step(1),
    { code: 'BracketRight', modifiers: ['primary', 'shift'] })
  register('tab.previous', () => t('tabs.previous'), ['previous tab'], 'Tab', ['primary', 'shift'], ['primary', 'alt', 'shift'], step(-1),
    { code: 'BracketLeft', modifiers: ['primary', 'shift'] })
  // Ctrl+W stays page.close (ui-sidebar-right): it closes the focused pane or the window.
  register('tab.close', () => t('tabs.close'), ['close tab'], 'KeyW', ['primary', 'shift'], ['primary', 'alt', 'shift'], () => {
    const target = activeTab()
    return target === undefined ? { status: 'blocked', reason: t('shortcut.noSession') }
      : { status: 'handled', run: () => { navigation.closeTab(target) } }
  })
  register('tab.reopen', () => t('tabs.reopen'), ['reopen closed tab'], 'KeyT', ['primary', 'shift'], ['primary', 'alt', 'shift'], () => (
    navigation.tabs.getSnapshot().closed.length === 0
      ? { status: 'blocked', reason: t('shortcut.noSession') }
      : { status: 'handled', run: () => { navigation.reopenClosedTab() } }))
  for (let n = 1; n <= 9; n++) {
    register(`tab.goto-${String(n)}`, () => t('tabs.goto', { n }), [`tab ${String(n)}`], `Digit${String(n)}`, ['primary'], ['primary', 'alt'], () => {
      const { ids } = navigation.tabs.getSnapshot()
      // Tab 9 is the last tab, as in browsers.
      const target = n === 9 ? ids.at(-1) : ids[n - 1]
      return target === undefined ? { status: 'blocked', reason: t('shortcut.noSession') }
        : { status: 'handled', run: () => { navigation.openSession(target) } }
    })
  }
  // Command palette (specs/client/0008): Mod+P stays the Files panel.
  if (togglePalette !== undefined) {
    register('palette.open', () => t('palette.title'), ['command palette', 'palette', 'jump'], 'KeyP', ['primary', 'shift'],
      ['primary', 'alt', 'shift'], () => ({ status: 'handled', run: togglePalette }))
  }
}
