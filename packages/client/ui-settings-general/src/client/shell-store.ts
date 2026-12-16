/** Shared settings viewing state for its mouse, command, and deep-link entry points. */
import { defineStore, type EngineStoreHandle } from '@squidharness/squid-client-store'

/** A navigation the open panel has not applied yet: it may first ask to discard unsaved changes. */
export interface SettingsShellRequest {
  section: string
  anchor?: string | undefined
}

type State = {
  open: boolean
  activeId: string | undefined
  /** Row to scroll into view and highlight once the active page renders it. */
  anchor: string | undefined
  /** Pending navigation, applied by the panel. */
  request: SettingsShellRequest | undefined
}
type Actions = {
  open(draft: State): void
  close(draft: State): void
  select(draft: State, id: string): void
  openSection(draft: State, id: string): void
  navigate(draft: State, target: SettingsShellRequest): void
  show(draft: State, target: SettingsShellRequest): void
  consumeRequest(draft: State): void
  clearAnchor(draft: State): void
}

/**
 * Declare the settings dialog state and its complete mutation API.
 * @returns one root-scoped store handle for the settings shell.
 */
export function createSettingsShellStore(): EngineStoreHandle<State, Actions> {
  return defineStore({
    init: (): State => ({ open: false, activeId: undefined, anchor: undefined, request: undefined }),
    actions: {
      open: (d) => { d.open = true },
      close: (d) => { d.open = false; d.activeId = undefined; d.anchor = undefined; d.request = undefined },
      select: (d, id: string) => { d.activeId = id; d.anchor = undefined },
      openSection: (d, id: string) => { d.activeId = id; d.anchor = undefined; d.open = true },
      navigate: (d, target: SettingsShellRequest) => { d.open = true; d.request = { ...target } },
      show: (d, target: SettingsShellRequest) => { d.activeId = target.section; d.anchor = target.anchor },
      consumeRequest: (d) => { d.request = undefined },
      clearAnchor: (d) => { d.anchor = undefined },
    },
  })
}
