/**
 * The browse picking occupant (package-internal; the `./client` surface
 * exposes only the Loader exports). Same-package tests exercise it directly
 * through this module.
 */
import { createElement, useMemo } from 'react'
import type { ReactElement } from 'react'
import type { DirectoryListing, DirectoryPlaces, WorkspaceView } from '@squidharness/squid-api-remotes/client'
import type { Translate } from '@squidharness/squid-client-locale/client'
// Type-only: the owner contract of the directory-flow holes.
import type { DirectoryFlowOwnerProps } from '@squidharness/squid-client-ui-workspace/client'
import type { LocationMemory, RecentWorkspace } from './DirectoryBrowser.tsx'
import { DirectoryBrowser } from './DirectoryBrowser.tsx'

/** Injected face: the browse wire calls, copy, and the page-lifetime location (bound in apply's closure). */
export interface BrowseFlowInjected {
  /** List one directory level (absent path = the Host home directory); the signal aborts a superseded scan. */
  listDirectory: (path?: string, signal?: AbortSignal) => Promise<DirectoryListing>
  /** Discover the Host's roots for the sidebar. */
  listPlaces: (signal?: AbortSignal) => Promise<DirectoryPlaces>
  /** Create one child directory under an existing parent. */
  createDirectory: (path: string, name: string) => Promise<string>
  /** Where the dialog last stood, shared by both holes for the page's lifetime. */
  memory: LocationMemory
  /** Localized dialog copy (this package's namespace). */
  t: Translate
}

/** The global workspace selector every slot occupant receives. */
export interface WorkspacesProp {
  /** Selector hook over the Workspace Controller snapshot. */
  useWorkspaces: <S>(selector: (state: { items: readonly WorkspaceView[] }) => S) => S
}

/**
 * Recent workspaces, most recently updated first.
 * @param items - the workspace snapshot items.
 * @returns title and path per workspace.
 */
export function recentWorkspaces(items: readonly WorkspaceView[]): RecentWorkspace[] {
  return [...items]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map(workspace => ({ title: workspace.title, path: workspace.path }))
}

/**
 * Flow occupant: adapts the hole's owner conversation onto the browser
 * dialog — a confirmed directory is the picked path, dismissal is the
 * cancellation. Browse failures stay inside the dialog's own alert surfaces,
 * so the owner's `onError` arm is never driven by this occupant.
 * @param props - owner conversation, the workspace selector, and the injected browse face.
 * @returns the dialog element (renders nothing while closed).
 */
export function BrowseDirectoryFlow(props: DirectoryFlowOwnerProps & BrowseFlowInjected & WorkspacesProp): ReactElement {
  const items = props.useWorkspaces(state => state.items)
  const recent = useMemo(() => recentWorkspaces(items), [items])
  return createElement(DirectoryBrowser, {
    open: props.open,
    busy: props.busy,
    listDirectory: props.listDirectory,
    listPlaces: props.listPlaces,
    createDirectory: props.createDirectory,
    recent,
    memory: props.memory,
    t: props.t,
    onOpen: props.onPicked,
    onClose: props.onCancel,
  })
}
