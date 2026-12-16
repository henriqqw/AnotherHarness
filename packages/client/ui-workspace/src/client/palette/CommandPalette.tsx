/**
 * Command palette overlay (specs/client/0008): one modal combobox that finds
 * open tabs, Sessions, Workspaces, commands and the current Workspace's files.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import clsx from 'clsx'
import { Modal } from '@squidharness/squid-client-ui-primitives'
import type { SessionId } from '@squidharness/squid-session/types'
import type { CommandPaletteProps } from '../contract/slots.ts'
import {
  fileRows, PALETTE_SECTIONS, paletteRows, parsePaletteQuery, rankPalette,
  type PaletteRow, type PaletteSection,
} from './rows.ts'
import css from './CommandPalette.module.css'

/** Files are looked up after this pause in typing. */
const FILE_DEBOUNCE_MS = 120
/** Files need this many characters, so an empty query never walks the Workspace. */
const FILE_MIN_QUERY = 2

/** The palette overlay; renders nothing while closed. */
export function CommandPalette(props: CommandPaletteProps) {
  const open = props.usePalette(state => state.open)
  return (
    <Modal open={open} onClose={props.close} title={props.t('palette.title')} headless shortcutModal="palette" className={css.dialog ?? ''}>
      {open && <PaletteBody {...props} />}
    </Modal>
  )
}

function PaletteBody({
  useTabs, useShortcuts, useFiles, useSessions, useWorkspaces, usePanelInfo,
  close, openSession, startSessionIn, resolveCommand, t,
}: CommandPaletteProps) {
  // The element that had focus before the palette: commands resolve against it.
  const [returnTarget] = useState<Element | null>(() => document.activeElement)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const [files, setFiles] = useState<readonly string[]>([])
  const list = useSessions(state => state)
  const workspaces = useWorkspaces(state => state.items)
  const archivedSessionIds = useWorkspaces(state => state.archivedSessionIds)
  const tabs = useTabs(state => state.ids)
  const catalog = useShortcuts(rows => rows)
  const fileLookup = useFiles(lookup => lookup)
  const panelActive = usePanelInfo(info => info.activePanelId !== null)
  const currentId: SessionId | undefined = panelActive
    ? undefined
    : Object.values(list.byId).find(session => (session.retainedBy.mainView ?? 0) > 0)?.id
  const parsed = parsePaletteQuery(query)
  const wantsFiles = parsed.scope !== 'commands' && fileLookup !== null && currentId !== undefined
    && parsed.text.length >= FILE_MIN_QUERY

  useEffect(() => {
    if (!wantsFiles) { setFiles([]); return }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      fileLookup.list(currentId, parsed.text, controller.signal)
        .then((paths) => { if (!controller.signal.aborted) setFiles(paths) })
        .catch(() => { if (!controller.signal.aborted) setFiles([]) })
    }, FILE_DEBOUNCE_MS)
    return () => { clearTimeout(timer); controller.abort() }
  }, [wantsFiles, fileLookup, currentId, parsed.text])

  const rows = useMemo(() => rankPalette([
    ...paletteRows({ list, workspaces, archivedSessionIds, tabs, catalog }, {
      newSession: t('session.new'),
      untitled: t('session.untitled'),
      openSession: title => t('palette.openSession', { title }),
      newSessionIn: name => t('palette.newSessionIn', { name }),
    }, query),
    ...fileRows(files),
  ], parsed), [list, workspaces, archivedSessionIds, tabs, catalog, files, query, parsed, t])
  const activeIndex = rows.length === 0 ? -1 : Math.min(active, rows.length - 1)

  const baseId = useId()
  const optionId = (index: number) => `${baseId}-option-${String(index)}`
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // jsdom lacks scrollIntoView; browsers always have it.
    const option: Partial<Pick<Element, 'scrollIntoView'>> | null | undefined = listRef.current?.querySelector(`[data-index="${String(activeIndex)}"]`)
    option?.scrollIntoView?.({ block: 'nearest' })
  }, [activeIndex])

  /** Close first, then act once the dialog has returned focus. */
  const after = (action: () => void) => {
    close()
    setTimeout(action, 0)
  }
  const pick = (row: PaletteRow) => {
    const { action } = row
    switch (action.kind) {
      case 'session': after(() => { openSession(action.id) }); return
      case 'workspace': after(() => { startSessionIn(action.id) }); return
      case 'file': {
        if (fileLookup === null || currentId === undefined) return
        const sessionId = currentId
        after(() => { fileLookup.open(sessionId, action.path) })
        return
      }
      case 'command': {
        const resolution = resolveCommand(action.id, returnTarget)
        if (resolution.status === 'blocked') { setNotice(resolution.reason); return }
        if (resolution.status === 'pass') { setNotice(t('palette.unavailable')); return }
        after(() => { resolution.run() })
        return
      }
      /* v8 ignore next 2 -- closed PaletteAction union */
      default: action satisfies never
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    const move = (index: number) => { event.preventDefault(); setActive(Math.max(0, Math.min(rows.length - 1, index))) }
    if (event.key === 'ArrowDown') move(activeIndex + 1)
    else if (event.key === 'ArrowUp') move(activeIndex - 1)
    else if (event.key === 'PageDown') move(activeIndex + 8)
    else if (event.key === 'PageUp') move(activeIndex - 8)
    else if (event.key === 'Enter') {
      event.preventDefault()
      const row = rows[activeIndex]
      if (row !== undefined) pick(row)
    }
  }

  const sections = PALETTE_SECTIONS.flatMap((section) => {
    const members = rows.flatMap((row, index) => row.section === section && row.exact !== true ? [{ row, index }] : [])
    return members.length === 0 ? [] : [{ section, members }]
  })
  const exact = rows.flatMap((row, index) => row.exact === true ? [{ row, index }] : [])
  const renderRow = ({ row, index }: { row: PaletteRow; index: number }) => (
    <div
      key={row.key}
      id={optionId(index)}
      data-index={index}
      role="option"
      aria-selected={index === activeIndex}
      className={clsx(css.option, index === activeIndex && css.active)}
      onPointerMove={() => { if (index !== activeIndex) setActive(index) }}
      onClick={() => { pick(row) }}
    >
      <span className={css.label}>{row.label}</span>
      {row.detail !== undefined && row.detail !== '' && <span className={css.detail}>{row.detail}</span>}
      {row.keys !== undefined && row.keys.length > 0 && (
        <span className={css.keys} aria-hidden="true">
          {row.keys.map(key => <kbd key={key} className={css.key}>{key}</kbd>)}
        </span>
      )}
    </div>
  )
  const sectionLabel = (section: PaletteSection) => t(`palette.section.${section}`)

  return (
    <div className={css.palette}>
      <div className={css.inputRow}>
        <span className={css.prompt} aria-hidden="true">›</span>
        <input
          className={css.input}
          data-modal-autofocus
          role="combobox"
          aria-expanded="true"
          aria-controls={`${baseId}-list`}
          aria-activedescendant={activeIndex === -1 ? undefined : optionId(activeIndex)}
          aria-autocomplete="list"
          aria-label={t('palette.title')}
          placeholder={t('palette.placeholder')}
          value={query}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => { setQuery(event.target.value); setActive(0); setNotice(null) }}
          onKeyDown={onKeyDown}
        />
      </div>
      {notice !== null && <div className={css.notice} role="status">{notice}</div>}
      <div ref={listRef} id={`${baseId}-list`} className={css.list} role="listbox" aria-label={t('palette.results')}>
        {exact.map(renderRow)}
        {sections.map(({ section, members }) => (
          <div key={section} role="group" aria-label={sectionLabel(section)} className={css.group}>
            <div className={css.groupLabel} aria-hidden="true">[ {sectionLabel(section)} ]</div>
            {members.map(renderRow)}
          </div>
        ))}
        {rows.length === 0 && <div className={css.empty}>{t('palette.empty')}</div>}
      </div>
      <div className={css.footer} aria-hidden="true">{t('palette.hint')}</div>
    </div>
  )
}
