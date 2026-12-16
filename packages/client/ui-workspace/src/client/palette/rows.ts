/**
 * Command palette rows and ranking (specs/client/0008). Pure: the overlay
 * feeds snapshots in and runs the picked row's action.
 */
import type { SessionListState } from '@squidharness/squid-api-session-controller/client'
import type { WorkspaceId, WorkspaceView } from '@squidharness/squid-api-workspace-controller/client'
import type { ShortcutCatalogEntry, ShortcutCommandId } from '@squidharness/squid-client-shortcuts/client'
import type { SessionId } from '@squidharness/squid-session/types'

/** Palette sections in display order. */
export const PALETTE_SECTIONS = ['tabs', 'sessions', 'workspaces', 'commands', 'files'] as const
export type PaletteSection = typeof PALETTE_SECTIONS[number]

/** What a row does when picked. */
export type PaletteAction =
  | { readonly kind: 'session'; readonly id: SessionId }
  | { readonly kind: 'workspace'; readonly id: WorkspaceId }
  | { readonly kind: 'command'; readonly id: ShortcutCommandId }
  | { readonly kind: 'file'; readonly path: string }

/** One palette row. */
export interface PaletteRow {
  /** Unique across sections. */
  readonly key: string
  readonly section: PaletteSection
  readonly label: string
  /** Secondary text: Workspace, path or nothing. */
  readonly detail?: string | undefined
  /** Effective shortcut keycaps for command rows. */
  readonly keys?: readonly string[] | undefined
  /** Extra words that match but are not shown (aliases). */
  readonly aliases?: readonly string[] | undefined
  /** Ranks above every other row (a pasted Session id). */
  readonly exact?: boolean
  readonly action: PaletteAction
}

/** Which rows a query asks for. */
export interface PaletteQuery {
  readonly scope: 'all' | 'commands' | 'files'
  readonly text: string
}

/**
 * Split the scope prefix from a raw query: `>` lists commands, `@` lists files.
 * @param raw - input text.
 * @returns scope and the trimmed search text.
 */
export function parsePaletteQuery(raw: string): PaletteQuery {
  const trimmed = raw.trimStart()
  if (trimmed.startsWith('>')) return { scope: 'commands', text: trimmed.slice(1).trim() }
  if (trimmed.startsWith('@')) return { scope: 'files', text: trimmed.slice(1).trim() }
  return { scope: 'all', text: trimmed.trim() }
}

/**
 * Fuzzy subsequence score, case-insensitive. Consecutive characters, word
 * starts and a match at the very start score higher; shorter texts win ties.
 * @param query - search text; empty matches everything with score 0.
 * @param text - candidate text.
 * @returns a score, or null when the query is not a subsequence of the text.
 */
export function fuzzyScore(query: string, text: string): number | null {
  if (query === '') return 0
  const needle = query.toLocaleLowerCase()
  const hay = text.toLocaleLowerCase()
  let score = 0
  let from = 0
  let previous = -2
  for (const char of needle) {
    if (char === ' ') continue
    const index = hay.indexOf(char, from)
    if (index === -1) return null
    score += 1
    if (index === previous + 1) score += 4
    if (index === 0) score += 6
    else if (/[\s/\\._-]/u.test(hay.charAt(index - 1))) score += 3
    previous = index
    from = index + 1
  }
  return score - hay.length / 100
}

/** Default number of rows per section, without and with a query. */
const LIMITS: Readonly<Record<PaletteSection, readonly [number, number]>> = {
  tabs: [9, 6], sessions: [6, 8], workspaces: [4, 5], commands: [6, 8], files: [0, 12],
}

/**
 * Rank rows for a query: the scope filters sections, each row scores on its
 * label (or, weaker, its detail and aliases), sections keep their fixed order
 * and are capped, and exact rows lead.
 * @param rows - every candidate row.
 * @param query - parsed query.
 * @returns rows to show, in order.
 */
export function rankPalette(rows: readonly PaletteRow[], query: PaletteQuery): PaletteRow[] {
  const allowed = (section: PaletteSection): boolean => query.scope === 'all'
    || (query.scope === 'commands' ? section === 'commands' : section === 'files')
  const scored = rows.flatMap((row, index) => {
    if (!allowed(row.section)) return []
    if (row.exact === true) return [{ row, score: Infinity, index }]
    const label = fuzzyScore(query.text, row.label)
    const extra = [row.detail, ...row.aliases ?? []].flatMap((text) => {
      const value = text === undefined ? null : fuzzyScore(query.text, text)
      return value === null ? [] : [value / 2]
    })
    const best = Math.max(label ?? -Infinity, ...extra)
    return best === -Infinity ? [] : [{ row, score: best, index }]
  })
  const limitIndex = query.text === '' ? 0 : 1
  const exact = scored.filter(item => item.score === Infinity).map(item => item.row)
  const bySection = PALETTE_SECTIONS.flatMap((section) => {
    // A scoped query lists its one section in full.
    const limit = query.scope === 'all' ? LIMITS[section][limitIndex] : 50
    return scored
      .filter(item => item.row.section === section && item.score !== Infinity)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, limit)
      .map(item => item.row)
  })
  return [...exact, ...bySection]
}

/** Snapshots the Session-side sources read. */
export interface PaletteSnapshots {
  readonly list: SessionListState
  readonly workspaces: readonly WorkspaceView[]
  readonly archivedSessionIds: readonly SessionId[]
  readonly tabs: readonly SessionId[]
  readonly catalog: readonly ShortcutCatalogEntry[]
}

/** Localized labels the builders need. */
export interface PaletteLabels {
  readonly newSession: string
  readonly untitled: string
  readonly openSession: (title: string) => string
  readonly newSessionIn: (workspace: string) => string
}

/** Commands the palette never lists: opening it from itself is a no-op. */
const HIDDEN_COMMANDS = new Set(['palette.open'])

/**
 * Build the tab, Session, Workspace and command rows, plus a leading row for
 * a pasted Session id.
 * @param snapshots - current lists.
 * @param labels - localized labels.
 * @param rawQuery - the raw query, matched exactly against Session ids.
 * @returns every candidate row except files.
 */
export function paletteRows(snapshots: PaletteSnapshots, labels: PaletteLabels, rawQuery: string): PaletteRow[] {
  const { list, workspaces, archivedSessionIds, tabs, catalog } = snapshots
  const archived = new Set(archivedSessionIds)
  const workspaceOf = new Map<SessionId, WorkspaceView>()
  for (const workspace of workspaces) for (const id of workspace.sessionIds) workspaceOf.set(id, workspace)
  const titleOf = (id: SessionId): string => {
    const summary = list.byId[id]
    if (summary === undefined) return labels.untitled
    if (summary.blank) return labels.newSession
    return summary.displayTitle.trim() === '' ? labels.untitled : summary.displayTitle
  }
  const open = new Set(tabs)
  const pasted = rawQuery.trim() as SessionId
  const exact: PaletteRow[] = pasted !== '' && list.byId[pasted] !== undefined && !archived.has(pasted)
    ? [{
      key: `exact:${pasted}`, section: 'sessions', label: labels.openSession(titleOf(pasted)), exact: true,
      detail: workspaceOf.get(pasted)?.title, action: { kind: 'session', id: pasted },
    }]
    : []
  const tabRows = tabs.flatMap((id): PaletteRow[] => list.byId[id] === undefined ? [] : [{
    key: `tab:${id}`, section: 'tabs', label: titleOf(id), detail: workspaceOf.get(id)?.title,
    action: { kind: 'session', id },
  }])
  const sessionRows = list.ids
    .flatMap((id) => {
      const summary = list.byId[id]
      if (summary === undefined || summary.blank || archived.has(id) || open.has(id) || summary.origin === 'subagent') return []
      return [summary]
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((summary): PaletteRow => ({
      key: `session:${summary.id}`, section: 'sessions', label: titleOf(summary.id),
      detail: workspaceOf.get(summary.id)?.title, action: { kind: 'session', id: summary.id },
    }))
  const workspaceRows = workspaces.map((workspace): PaletteRow => ({
    key: `workspace:${workspace.workspaceId}`, section: 'workspaces', label: labels.newSessionIn(workspace.title),
    detail: workspace.path, aliases: [workspace.title], action: { kind: 'workspace', id: workspace.workspaceId },
  }))
  const commandRows = catalog
    .filter(entry => !HIDDEN_COMMANDS.has(entry.id))
    .map((entry): PaletteRow => ({
      key: `command:${entry.id}`, section: 'commands', label: entry.label, keys: entry.keys,
      aliases: entry.aliases, action: { kind: 'command', id: entry.id },
    }))
  return [...exact, ...tabRows, ...sessionRows, ...workspaceRows, ...commandRows]
}

/**
 * Rows for files returned by the current Session's file lookup.
 * @param paths - Workspace-relative or absolute file paths.
 * @returns file rows labelled by file name with the folder as detail.
 */
export function fileRows(paths: readonly string[]): PaletteRow[] {
  return paths.map((path) => {
    const parts = path.split(/[\\/]/u)
    const name = parts.at(-1) ?? path
    const folder = parts.slice(0, -1).join('/')
    return {
      key: `file:${path}`, section: 'files', label: name, detail: folder === '' ? undefined : folder,
      aliases: [path], action: { kind: 'file', path },
    }
  })
}
