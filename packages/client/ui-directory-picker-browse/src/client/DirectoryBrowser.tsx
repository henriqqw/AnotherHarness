/**
 * The in-app workspace-directory browser, laid out like a desktop file
 * explorer (spec workspace/0002): a toolbar with Back, Forward, Up, the path
 * bar, and a filter field; a places sidebar (home folders, drives and
 * volumes, WSL distributions, recent workspaces); one folder list; and the
 * footer with New folder, Show hidden files, Cancel, and Open.
 *
 * Every navigation lists the target first and only then swaps the view, so a
 * failure leaves the current folder standing with its error. Successful moves
 * feed one Back/Forward history that starts empty on each open. The list is a
 * listbox driven by `aria-activedescendant`: single click selects, double
 * click and Enter enter, Ctrl/Cmd+Enter and Open pick. The Host translates
 * typed path forms; this component never rewrites a path.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactElement } from 'react'
import clsx from 'clsx'
import {
  Button, IconCheckOutlineRegular, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconChevronUpOutlineRegular,
  IconEditOutlineRegular, IconSearchOutlineRegular, Modal, Tooltip,
} from '@squidharness/squid-client-ui-primitives'
import type { DirectoryEntry, DirectoryListing, DirectoryPlace, DirectoryPlaces } from '@squidharness/squid-api-remotes/client'
import type { Translate } from '@squidharness/squid-client-locale/client'
import { FolderGlyph, NewFolderGlyph, PlaceGlyph, RecentGlyph } from './icons.tsx'
import css from './DirectoryBrowser.module.css'

/** One recent workspace the sidebar offers. */
export interface RecentWorkspace {
  /** Display title. */
  title: string
  /** Workspace directory. */
  path: string
}

/** Where the dialog last stood, kept for the page's lifetime by the flow. */
export interface LocationMemory {
  /** The folder shown when the dialog last closed. */
  last: string | undefined
}

/** Owner-supplied browser props: browse calls, pick semantics, and copy. */
export interface DirectoryBrowserProps {
  /** Dialog visibility. */
  open: boolean
  /**
   * List one directory level (absent path = the Host home directory). A
   * rejection may carry `{ rpcError: { code, message, details } }`.
   */
  listDirectory: (path?: string, signal?: AbortSignal) => Promise<DirectoryListing>
  /** Discover the Host's roots for the sidebar. */
  listPlaces: (signal?: AbortSignal) => Promise<DirectoryPlaces>
  /** Create one child directory under an existing parent. */
  createDirectory: (path: string, name: string) => Promise<string>
  /** Recent workspaces, most recently updated first (the sidebar shows five). */
  recent: readonly RecentWorkspace[]
  /** The page-lifetime opening location. */
  memory: LocationMemory
  /** The operator confirmed a directory (the selection, else the current folder). */
  onOpen: (path: string) => void
  /** Close without picking (mask, Escape, Cancel). */
  onClose: () => void
  /** The owner's confirm is in flight: the dialog goes inert. */
  busy: boolean
  /** Localized copy. */
  t: Translate
}

/** How long a scan stays silent before the floating "Loading…" pill appears. */
const SLOW_SCAN_DELAY_MS = 300

/** Recent workspaces the sidebar lists. */
const RECENT_LIMIT = 5

/** The structured Host failure a rejection may carry. */
function remoteFailure(error: unknown): { code?: unknown; message?: unknown; details?: unknown } | null {
  if (error === null || typeof error !== 'object' || !('rpcError' in error)) return null
  const rpcError = error.rpcError
  return rpcError !== null && typeof rpcError === 'object' ? rpcError : null
}

/**
 * Localized failure text: an unreachable path gets the copy for its reason,
 * any other Host failure keeps the Host's message.
 */
function failureText(error: unknown, t: Translate): string {
  const failure = remoteFailure(error)
  if (failure?.code === 'directory-picker/unreachable' && failure.details !== null && typeof failure.details === 'object') {
    const details = failure.details as { path?: unknown; reason?: unknown }
    switch (details.reason) {
      case 'timeout': return t('browser.error.timeout', { path: String(details.path) })
      case 'other-distribution': return t('browser.error.otherDistribution')
      case 'windows-path': return t('browser.error.windowsPath')
      case 'posix-path': return t('browser.error.posixPath')
      default: break
    }
  }
  if (typeof failure?.message === 'string') return failure.message
  return error instanceof Error ? error.message : String(error)
}

/** Whether a path names a Windows location (drive or UNC); such paths compare case-insensitively. */
function windowsLike(path: string): boolean {
  return /^[A-Za-z]:/u.test(path) || path.startsWith('\\\\')
}

/** Path equality as the Host's file system sees it. */
function samePath(left: string, right: string): boolean {
  if (left === right) return true
  return windowsLike(left) && windowsLike(right) && left.toLowerCase() === right.toLowerCase()
}

/**
 * The parent of a workspace directory, for the opening location. Roots
 * (`/`, `C:\`) and separator-free text have none.
 * @param path - an absolute Host path.
 * @returns the parent path, or undefined.
 */
export function parentPath(path: string): string | undefined {
  const separator = windowsLike(path) ? '\\' : '/'
  const trimmed = path.length > 1 && path.endsWith(separator) ? path.slice(0, -1) : path
  const cut = trimmed.lastIndexOf(separator)
  if (cut === -1 || trimmed === path.slice(0, cut + 1)) return undefined
  const parent = trimmed.slice(0, cut)
  if (separator === '/') return parent === '' ? '/' : parent
  // `C:\x` → `C:\`; `\\server\share\x` → `\\server\share`.
  return /^[A-Za-z]:$/u.test(parent) ? `${parent}\\` : parent
}

/**
 * Breadcrumb rows: inside the home subtree the chain starts at a localized
 * Home crumb; outside it the full ancestry shows.
 */
function displayCrumbs(listing: DirectoryListing, homeLabel: string): DirectoryEntry[] {
  const homeIndex = listing.crumbs.findIndex(crumb => crumb.path === listing.home)
  if (homeIndex === -1) return listing.crumbs
  return [{ name: homeLabel, path: listing.home, hidden: false }, ...listing.crumbs.slice(homeIndex + 1)]
}

/**
 * The rows the list shows: a case-insensitive substring filter; hidden
 * folders only with the toggle on or a dot-led filter that matches them.
 */
export function visibleEntries(entries: readonly DirectoryEntry[], filter: string, showHidden: boolean): readonly DirectoryEntry[] {
  const needle = filter.toLowerCase()
  return entries.filter(entry => (showHidden || !entry.hidden || needle.startsWith('.'))
    && entry.name.toLowerCase().includes(needle))
}

/** A history move a successful listing applies. */
type Move = 'push' | 'back' | 'forward' | 'stay'

/** One navigation request. */
interface Navigation {
  /** Target; absent lists the Host home. */
  path?: string | undefined
  /** History effect on success. */
  move: Move
  /** Entry to select in the landed folder. */
  select?: string | undefined
  /** The sidebar place this listing reaches, whose reach it settles. */
  place?: string | undefined
  /** A failure falls back to the Host home silently (the opening location). */
  fallbackHome?: boolean
  /** Success closes the path editor. */
  closeEditor?: boolean
}

/** Sidebar group order and membership. */
const GROUPS: readonly { key: 'places' | 'locations' | 'wsl'; kinds: readonly DirectoryPlace['kind'][] }[] = [
  { key: 'places', kinds: ['home', 'desktop', 'documents', 'downloads'] },
  { key: 'locations', kinds: ['root', 'drive', 'network-drive', 'volume'] },
  { key: 'wsl', kinds: ['wsl-distribution'] },
]

/** The row label of one place. */
function placeLabel(place: DirectoryPlace, t: Translate): string {
  switch (place.kind) {
    case 'home': return t('browser.home')
    case 'desktop': return t('browser.place.desktop')
    case 'documents': return t('browser.place.documents')
    case 'downloads': return t('browser.place.downloads')
    case 'root': return t('browser.place.root')
    case 'drive': return windowsLike(place.path) ? t('browser.place.drive', { name: place.name }) : place.name
    case 'network-drive': return t('browser.place.networkDrive', { name: place.name })
    case 'wsl-distribution': return place.name === '' ? t('browser.place.thisDistribution') : place.name
    case 'volume': return place.name
    /* v8 ignore next 2 -- closed-union backstop */
    default: return place.path
  }
}

/** One sidebar row. */
function SidebarRow({ icon, label, caption, path, current, dimmed, disabled, onClick }: {
  icon: ReactElement
  label: string
  caption?: string | undefined
  path: string
  current: boolean
  dimmed: boolean
  disabled: boolean
  onClick: () => void
}): ReactElement {
  return (
    <Tooltip label={path} side="right" portal delayMs={500}>
      <button
        type="button"
        className={clsx(css.placeRow, current && css.placeRowCurrent, dimmed && css.placeRowDimmed)}
        aria-current={current ? 'location' : undefined}
        disabled={disabled}
        onClick={onClick}
      >
        <span className={css.placeIcon}>{icon}</span>
        <span className={css.placeLabel}>{label}</span>
        {caption !== undefined && <span className={css.placeCaption}>{caption}</span>}
      </button>
    </Tooltip>
  )
}

/**
 * Render the directory-browser dialog.
 * @param props - owner-controlled browser props.
 * @returns the dialog element (null while closed).
 */
export function DirectoryBrowser({
  open, listDirectory, listPlaces, createDirectory, recent, memory, onOpen, onClose, busy, t,
}: DirectoryBrowserProps): ReactElement | null {
  const [listing, setListing] = useState<DirectoryListing | null>(null)
  const [places, setPlaces] = useState<DirectoryPlaces | null>(null)
  // Reach learned in this dialog session, by place path: false after a failed
  // listing, true after a successful one; overrides the discovered status.
  const [reach, setReach] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [back, setBack] = useState<readonly string[]>([])
  const [forward, setForward] = useState<readonly string[]>([])
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const [pathDraft, setPathDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [slowScan, setSlowScan] = useState(false)
  const [scanWindow, setScanWindow] = useState(0)
  const [folderDraft, setFolderDraft] = useState<string | null>(null)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const listId = useId()
  const listRef = useRef<HTMLDivElement | null>(null)
  const filterRef = useRef<HTMLInputElement | null>(null)
  const pathInputRef = useRef<HTMLInputElement | null>(null)
  const crumbTrailRef = useRef<HTMLSpanElement | null>(null)
  const composingRef = useRef(false)
  const requestSeq = useRef(0)
  const scanController = useRef<AbortController | null>(null)
  const openGeneration = useRef(0)
  const listingRef = useRef<DirectoryListing | null>(null)
  const focusListOnLand = useRef(false)
  // Read at open time only: a workspace list that changes while the dialog is
  // up must not move it.
  const recentRef = useRef(recent)
  recentRef.current = recent

  useEffect(() => () => {
    requestSeq.current += 1
    openGeneration.current += 1
    scanController.current?.abort()
  }, [])

  const compositionGuard = {
    onCompositionStart: () => { composingRef.current = true },
    onCompositionEnd: () => { composingRef.current = false },
  }

  /** Settle a place's learned reach. */
  const learnReach = useCallback((path: string, reachable: boolean) => {
    setReach((previous) => {
      if (previous.get(path) === reachable) return previous
      const next = new Map(previous)
      next.set(path, reachable)
      return next
    })
  }, [])

  /** List a target, then swap the view and apply the history move. Newer intent supersedes. */
  const navigate = useCallback((request: Navigation) => {
    scanController.current?.abort()
    const controller = new AbortController()
    scanController.current = controller
    const seq = ++requestSeq.current
    setLoading(true)
    setSlowScan(false)
    setScanWindow(value => value + 1)
    listDirectory(request.path, controller.signal).then((next) => {
      if (seq !== requestSeq.current) return
      const from = listingRef.current?.path
      // The opening listing has nothing to leave; every later move does.
      if (from !== undefined) {
        switch (request.move) {
          case 'push':
            if (!samePath(from, next.path)) {
              setBack(previous => [...previous, from])
              setForward([])
            }
            break
          case 'back':
            setBack(previous => previous.slice(0, -1))
            setForward(previous => [from, ...previous])
            break
          case 'forward':
            setForward(previous => previous.slice(1))
            setBack(previous => [...previous, from])
            break
          case 'stay':
            break
          /* v8 ignore next 2 -- closed-union backstop */
          default:
            break
        }
      }
      listingRef.current = next
      setListing(next)
      setSelectedPath(request.select === undefined
        ? null
        : (next.entries.find(entry => samePath(entry.path, request.select as string))?.path ?? null))
      setFilter('')
      setError(null)
      setLoading(false)
      if (request.closeEditor === true) setPathDraft(null)
      if (request.place !== undefined) learnReach(request.place, true)
      learnReach(next.path, true)
    }, (reason: unknown) => {
      if (seq !== requestSeq.current) return
      setLoading(false)
      if (request.place !== undefined) learnReach(request.place, false)
      if (request.fallbackHome === true) {
        navigate({ move: 'stay' })
        return
      }
      setError(failureText(reason, t))
    })
  }, [listDirectory, learnReach, t])

  // Each open starts a fresh session at the opening location; closing
  // invalidates in-flight work so a late answer cannot repopulate the dialog.
  useEffect(() => {
    openGeneration.current += 1
    if (!open) {
      scanController.current?.abort()
      requestSeq.current += 1
      setLoading(false)
      setError(null)
      setPathDraft(null)
      setFolderDraft(null)
      setCreateError(null)
      return
    }
    listingRef.current = null
    setListing(null)
    setPlaces(null)
    setReach(new Map())
    setBack([])
    setForward([])
    setSelectedPath(null)
    setFilter('')
    setShowHidden(false)
    setCreatingFolder(false)
    focusListOnLand.current = true
    const newest = recentRef.current[0]
    const start = memory.last ?? (newest === undefined ? undefined : parentPath(newest.path))
    navigate({ path: start, move: 'stay', fallbackHome: start !== undefined })
    const discovery = new AbortController()
    listPlaces(discovery.signal).then(setPlaces, () => {
      // Discovery failing leaves the sidebar with Recent only; the path bar still reaches every root.
    })
    return () => { discovery.abort() }
  }, [open, navigate, listPlaces, memory])

  // The folder on screen is where a reopen lands.
  useEffect(() => {
    if (open && listing !== null) memory.last = listing.path
  }, [open, listing, memory])

  // The slow-scan gate: each listing restarts the silence window.
  useEffect(() => {
    if (!loading) {
      setSlowScan(false)
      return
    }
    const timer = window.setTimeout(() => { setSlowScan(true) }, SLOW_SCAN_DELAY_MS)
    return () => { window.clearTimeout(timer) }
  }, [loading, scanWindow])

  // The list takes focus once the opening listing lands.
  useEffect(() => {
    if (listing === null || !focusListOnLand.current) return
    focusListOnLand.current = false
    listRef.current?.focus()
  }, [listing])

  // Deep ancestry keeps its tail in view.
  const crumbTail = listing?.path
  useEffect(() => {
    const trail = crumbTrailRef.current
    if (trail !== null) trail.scrollLeft = trail.scrollWidth
  }, [crumbTail, pathDraft])

  // The editor opens holding the whole path, selected for replacement.
  const editing = pathDraft !== null
  useEffect(() => {
    if (editing) pathInputRef.current?.select()
  }, [editing])

  const visible = useMemo(
    () => (listing === null ? [] : visibleEntries(listing.entries, filter, showHidden)),
    [listing, filter, showHidden],
  )
  const selectedIndex = visible.findIndex(entry => entry.path === selectedPath)
  const selected = selectedIndex === -1 ? null : (visible[selectedIndex] as DirectoryEntry)

  useEffect(() => {
    if (selectedIndex === -1) return
    document.getElementById(`${listId}-${selectedIndex}`)?.scrollIntoView({ block: 'nearest' })
  }, [listId, selectedIndex])

  if (!open) return null

  const inert = busy || folderDraft !== null
  const current = listing?.path
  const parentCrumb = listing === null ? undefined : listing.crumbs.at(-2)
  const crumbs = listing === null ? [] : displayCrumbs(listing, t('browser.home'))

  // History and the path field are reached only through controls that
  // disable while inert, and the dialog-wide keys return early then.
  const goBack = (): void => {
    const target = back.at(-1)
    if (target !== undefined) navigate({ path: target, move: 'back' })
  }
  const goForward = (): void => {
    const target = forward[0]
    if (target !== undefined) navigate({ path: target, move: 'forward' })
  }
  const goUp = (): void => {
    if (parentCrumb !== undefined && current !== undefined) {
      navigate({ path: parentCrumb.path, move: 'push', select: current })
    }
  }
  const enter = (entry: DirectoryEntry | null): void => {
    if (entry !== null && !inert) navigate({ path: entry.path, move: 'push' })
  }
  const pickTarget = selected?.path ?? current
  const canPick = pickTarget !== undefined && !loading && !inert && !editing
  const pick = (): void => {
    if (canPick) onOpen(pickTarget)
  }
  const openEditor = (): void => {
    setPathDraft(current ?? '')
  }

  /** The first folder a filter shows, which becomes the selection; none for an empty filter. */
  const firstMatch = (text: string): string | null => (listing === null || text === ''
    ? null
    : (visibleEntries(listing.entries, text, showHidden)[0]?.path ?? null))

  /** Move the list selection by a key; the first press selects the first row. */
  const moveSelection = (key: string): boolean => {
    if (visible.length === 0) return false
    const last = visible.length - 1
    let index: number
    switch (key) {
      case 'ArrowDown': index = selectedIndex === -1 ? 0 : Math.min(last, selectedIndex + 1); break
      case 'ArrowUp': index = selectedIndex === -1 ? 0 : Math.max(0, selectedIndex - 1); break
      case 'Home': index = 0; break
      case 'End': index = last; break
      default: return false
    }
    setSelectedPath((visible[index] as DirectoryEntry).path)
    return true
  }

  /** Enter and Ctrl/Cmd+Enter, shared by the list and the filter. */
  const commitKey = (event: ReactKeyboardEvent): boolean => {
    if (event.key !== 'Enter' || composingRef.current) return false
    event.preventDefault()
    if (event.ctrlKey || event.metaKey) pick()
    else enter(selected)
    return true
  }

  const onListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (inert || event.altKey) return
    if (moveSelection(event.key)) {
      event.preventDefault()
      return
    }
    if (commitKey(event)) return
    if (event.key === 'Backspace') {
      event.preventDefault()
      if (!event.repeat) goUp()
      return
    }
    if (event.key === 'Escape' && filter !== '') {
      event.stopPropagation()
      setFilter('')
      return
    }
    if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      const next = filter + event.key
      setFilter(next)
      setSelectedPath(firstMatch(next))
      filterRef.current?.focus()
    }
  }

  const onFilterKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.altKey) return
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && moveSelection(event.key)) {
      event.preventDefault()
      return
    }
    if (commitKey(event)) return
    if (event.key === 'Escape') {
      event.stopPropagation()
      setFilter('')
      listRef.current?.focus()
    }
  }

  /** Dialog-wide bindings: history with Alt+arrows, and Ctrl/Cmd+L for the path field. */
  const onScopeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (inert) return
    if (event.altKey && !event.ctrlKey && !event.metaKey) {
      const action = { ArrowLeft: goBack, ArrowRight: goForward, ArrowUp: goUp }[event.key]
      if (action !== undefined) {
        event.preventDefault()
        action()
      }
      return
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') {
      event.preventDefault()
      openEditor()
    }
  }

  const confirmCreate = (): void => {
    /* v8 ignore next -- reentry fence: the nested dialog renders only with a folder and disables while creating */
    if (current === undefined || folderDraft === null || creatingFolder) return
    // The Host gets the original spelling; trimming only rejects a blank name.
    const name = folderDraft
    if (name.trim() === '') return
    setCreatingFolder(true)
    setCreateError(null)
    const generation = openGeneration.current
    createDirectory(current, name).then((createdPath) => {
      if (generation !== openGeneration.current) return
      setCreatingFolder(false)
      setFolderDraft(null)
      navigate({ path: current, move: 'stay', select: createdPath })
      focusListOnLand.current = true
    }, (reason: unknown) => {
      if (generation !== openGeneration.current) return
      setCreatingFolder(false)
      setCreateError(failureText(reason, t))
    })
  }

  const homePath = listing?.home
  const placeRows = (group: typeof GROUPS[number]): ReactElement[] => (places?.places ?? [])
    .filter(place => group.kinds.includes(place.kind))
    .map((place) => {
      const learned = reach.get(place.path)
      const unavailable = learned === false || (learned === undefined && place.status === 'unavailable')
      const caption = unavailable
        ? t('browser.status.unavailable')
        : place.status === 'stopped' && learned !== true ? t('browser.status.stopped') : undefined
      const system = place.kind === 'drive' && homePath !== undefined && windowsLike(place.path)
        && homePath.toLowerCase().startsWith(place.path.toLowerCase())
      return (
        <SidebarRow
          key={`${place.kind}:${place.path}`}
          icon={<PlaceGlyph kind={place.kind} system={system} />}
          label={placeLabel(place, t)}
          caption={caption}
          path={place.path}
          current={current !== undefined && samePath(current, place.path)}
          dimmed={unavailable}
          disabled={inert}
          onClick={() => { navigate({ path: place.path, move: 'push', place: place.path }) }}
        />
      )
    })

  const recentRows = recent.slice(0, RECENT_LIMIT)
  const listMessage = listing === null
    ? null
    : visible.length > 0
      ? null
      : filter !== '' ? t('browser.noMatch', { filter }) : t('browser.empty')

  return (
    <Modal
      open={open}
      // Only the topmost dialog closes, and an in-flight adoption pins the flow.
      onClose={() => { if (folderDraft === null && !busy) onClose() }}
      title={t('browser.title')}
      className={clsx(css.dialog)}
      headless
    >
      <div className={css.scope} onKeyDown={onScopeKeyDown}>
        <div className={css.header}>
          <h2 className={css.title}>{t('browser.title')}</h2>
          <div className={css.toolbar}>
            <Tooltip label={t('browser.back')} shortcutKeys={['Alt', '←']} side="bottom" portal>
              <Button variant="toolbar" size="sm" aria-label={t('browser.back')} icon={<IconChevronLeftOutlineRegular size={14} />} disabled={back.length === 0 || inert} onClick={goBack} />
            </Tooltip>
            <Tooltip label={t('browser.forward')} shortcutKeys={['Alt', '→']} side="bottom" portal>
              <Button variant="toolbar" size="sm" aria-label={t('browser.forward')} icon={<IconChevronRightOutlineRegular size={14} />} disabled={forward.length === 0 || inert} onClick={goForward} />
            </Tooltip>
            <Tooltip label={t('browser.up')} shortcutKeys={['Alt', '↑']} side="bottom" portal>
              <Button variant="toolbar" size="sm" aria-label={t('browser.up')} icon={<IconChevronUpOutlineRegular size={14} />} disabled={parentCrumb === undefined || inert} onClick={goUp} />
            </Tooltip>
            <div className={clsx(css.pathBar, editing && css.pathBarEditing)}>
              {pathDraft === null
                ? (
                  <>
                    <span className={css.crumbTrail} role="navigation" aria-label={t('browser.path')} ref={crumbTrailRef}>
                      {crumbs.map((crumb, index) => (
                        <span key={crumb.path} className={css.crumbSeat}>
                          {index > 0 && <IconChevronRightOutlineRegular size={12} className={css.crumbChevron} />}
                          <button
                            type="button"
                            className={css.crumb}
                            aria-current={index === crumbs.length - 1 ? 'location' : undefined}
                            disabled={inert}
                            onClick={() => { navigate({ path: crumb.path, move: 'push' }) }}
                          >
                            {crumb.name}
                          </button>
                        </span>
                      ))}
                    </span>
                    <Tooltip label={t('browser.editPath')} shortcutKeys={['Ctrl', 'L']} side="bottom" align="end" portal>
                      <button type="button" className={css.crumbEditZone} aria-label={t('browser.editPath')} disabled={inert} onClick={openEditor}>
                        <IconEditOutlineRegular size={14} className={css.crumbEditGlyph} />
                      </button>
                    </Tooltip>
                  </>
                )
                : (
                  <input
                    className={css.pathInput}
                    value={pathDraft}
                    aria-label={t('browser.editPath')}
                    autoFocus
                    spellCheck={false}
                    ref={pathInputRef}
                    disabled={inert}
                    onChange={(event) => { setPathDraft(event.target.value) }}
                    {...compositionGuard}
                    onBlur={() => {
                      // Window focus loss keeps the draft; leaving it inside the page restores the crumbs.
                      if (document.hasFocus()) setPathDraft(null)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        event.stopPropagation()
                        setPathDraft(null)
                        listRef.current?.focus()
                        return
                      }
                      if (event.key === 'Enter' && !composingRef.current) {
                        event.preventDefault()
                        if (pathDraft.trim() !== '') navigate({ path: pathDraft, move: 'push', closeEditor: true })
                      }
                    }}
                  />
                )}
            </div>
            <label className={css.filter}>
              <IconSearchOutlineRegular size={14} className={css.filterGlyph} />
              <input
                ref={filterRef}
                className={css.filterInput}
                value={filter}
                placeholder={t('browser.filter')}
                aria-label={t('browser.filter')}
                aria-controls={listId}
                spellCheck={false}
                disabled={inert}
                onChange={(event) => {
                  const next = event.target.value
                  setFilter(next)
                  setSelectedPath(firstMatch(next))
                }}
                {...compositionGuard}
                onKeyDown={onFilterKeyDown}
              />
            </label>
          </div>
        </div>
        <div className={css.body}>
          <nav className={css.sidebar} aria-label={t('browser.sidebar')}>
            {GROUPS.map((group) => {
              const rows = placeRows(group)
              if (rows.length === 0) return null
              return (
                <section key={group.key} className={css.group}>
                  <h3 className={css.groupTitle}>{t(`browser.group.${group.key}`)}</h3>
                  {rows}
                  {group.key === 'wsl' && places?.host === 'wsl' && <p className={css.groupNote}>{t('browser.wslNote')}</p>}
                </section>
              )
            })}
            {recentRows.length > 0 && (
              <section className={css.group}>
                <h3 className={css.groupTitle}>{t('browser.group.recent')}</h3>
                {recentRows.map(workspace => (
                  <SidebarRow
                    key={workspace.path}
                    icon={<RecentGlyph />}
                    label={workspace.title}
                    path={workspace.path}
                    current={current !== undefined && samePath(current, workspace.path)}
                    dimmed={false}
                    disabled={inert}
                    onClick={() => { navigate({ path: workspace.path, move: 'push' }) }}
                  />
                ))}
              </section>
            )}
          </nav>
          <div className={css.content}>
            <div
              id={listId}
              ref={listRef}
              className={css.list}
              role="listbox"
              aria-label={t('browser.folders')}
              aria-activedescendant={selectedIndex === -1 ? undefined : `${listId}-${selectedIndex}`}
              tabIndex={0}
              onKeyDown={onListKeyDown}
            >
              {visible.map((entry, index) => {
                const isSelected = index === selectedIndex
                return (
                  <div
                    key={entry.path}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={isSelected}
                    className={clsx(css.row, isSelected && css.rowSelected, entry.hidden && css.rowHidden)}
                    onMouseDown={(event) => {
                      // Keep focus on the listbox so its keys keep working after a click.
                      event.preventDefault()
                      listRef.current?.focus()
                    }}
                    onClick={() => { if (!inert) setSelectedPath(entry.path) }}
                    onDoubleClick={() => { enter(entry) }}
                  >
                    <FolderGlyph name={entry.name} hidden={entry.hidden} open={isSelected} className={css.rowIcon} />
                    <span className={css.rowName}>{entry.name}</span>
                  </div>
                )
              })}
              {listMessage !== null && <div className={css.listMessage}>{listMessage}</div>}
            </div>
            {loading && slowScan && <div className={clsx(css.status, css.loadingFloat)} role="status">{t('browser.loading')}</div>}
            {listing?.truncated === true && <div className={css.status} role="status">{t('browser.truncated')}</div>}
            {error !== null && <div className={css.error} role="alert">{error}</div>}
          </div>
        </div>
        <div className={css.footerBar}>
          <Button
            variant="outline"
            icon={<NewFolderGlyph size={14} />}
            disabled={listing === null || loading || inert || editing}
            onClick={() => {
              setFolderDraft('')
              setCreateError(null)
            }}
          >
            {t('browser.newFolder')}
          </Button>
          <button
            type="button"
            className={clsx(css.showHiddenToggle, showHidden && css.showHiddenToggleActive)}
            aria-pressed={showHidden}
            disabled={inert}
            onClick={() => { setShowHidden(previous => !previous) }}
          >
            {t('browser.showHidden')}
            {showHidden && <IconCheckOutlineRegular size={14} />}
          </button>
          <span className={css.footerGap} />
          <Button variant="outline" className={css.footerAction} disabled={inert} onClick={onClose}>{t('browser.cancel')}</Button>
          <Button variant="primary" className={css.footerAction} disabled={!canPick} onClick={pick}>{t('browser.open')}</Button>
        </div>
      </div>
      <Modal
        open={folderDraft !== null}
        onClose={() => { if (!creatingFolder) setFolderDraft(null) }}
        title={t('browser.newFolder')}
        className={clsx(css.createDialog)}
        headless
      >
        <div className={css.createBody}>
          <h3 className={css.createTitle}>{t('browser.newFolder')}</h3>
          <p className={css.createIn}>{t('browser.createIn', { name: crumbs.at(-1)?.name ?? current ?? '' })}</p>
          <input
            className={css.createInput}
            value={folderDraft ?? ''}
            aria-label={t('browser.folderName')}
            placeholder={t('browser.untitledFolder')}
            data-modal-autofocus
            disabled={creatingFolder}
            onChange={(event) => { setFolderDraft(event.target.value) }}
            {...compositionGuard}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !composingRef.current) {
                event.preventDefault()
                confirmCreate()
              }
              if (event.key === 'Escape') {
                event.stopPropagation()
                if (!creatingFolder) setFolderDraft(null)
              }
            }}
          />
          {createError !== null && <div className={css.error} role="alert">{createError}</div>}
          <div className={css.createActions}>
            <Button variant="outline" disabled={creatingFolder} onClick={() => { setFolderDraft(null) }}>{t('browser.cancel')}</Button>
            <Button variant="primary" disabled={creatingFolder || folderDraft === null || folderDraft.trim() === ''} onClick={confirmCreate}>
              {t('browser.create')}
            </Button>
          </div>
        </div>
      </Modal>
    </Modal>
  )
}
