/**
 * The groups as one WAI-ARIA tree: group headers, folder rows (tree mode) and
 * file rows are `treeitem`s at their level, with a single tab stop that the
 * arrow keys move. Up/Down walk the visible rows, Left/Right collapse, expand
 * or climb, Home/End jump; Enter opens a file's comparison or toggles a
 * container, Space and Delete run the row's stage and discard actions, and the
 * context-menu key opens the row's menu. Inline actions show on hover and
 * keyboard focus, as VS Code's do, and stay out of the tab order: every one of
 * them is also in the row's context menu.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from 'react'
import clsx from 'clsx'
import type { TranslateNS } from '@squidharness/squid-client-ui-slots'
import {
  FileTypeIcon, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, MenuSurface, classifyFileType,
} from '@squidharness/squid-client-ui-primitives'
import { SCM_LETTERS, SCM_TONES, splitPath, treeMove, type ScmRow, type ScmTone, type ScmTreeKey, type ScmViewMode } from './model.ts'
import type {} from './locales.ts'
import css from './SourceControlBody.module.css'

type T = TranslateNS<'sidebarSourceControl'>

/** One action on a row, shown inline and in the row's menu. */
export interface ScmRowAction {
  readonly id: string
  readonly label: string
  readonly icon?: ReactNode
  /** Shown inline on hover and focus; the context menu lists every action. */
  readonly inline?: boolean
  readonly danger?: boolean
  readonly disabled?: boolean
  /** Starts a new section in the context menu. */
  readonly separatorBefore?: boolean
  readonly run: () => void
}

/** What the tree asks of its owner. */
export interface ScmTreeHandlers {
  /** Open a file row's comparison. @param row - the file row. */
  readonly onOpen: (row: Extract<ScmRow, { kind: 'file' }>) => void
  /** Expand or collapse a group or folder. @param key - the row key. */
  readonly onToggle: (key: string) => void
  /** The actions of a row, in menu order. @param row - the row. @returns its actions. */
  readonly actionsOf: (row: ScmRow) => readonly ScmRowAction[]
  /** The action Space runs (stage or unstage). @param row - the row. @returns the action id, if any. */
  readonly spaceAction?: (row: ScmRow) => string | undefined
  /** The action Delete runs (discard). @param row - the row. @returns the action id, if any. */
  readonly deleteAction?: (row: ScmRow) => string | undefined
}

/** CSS class of each tone. */
const TONE_CLASS: Readonly<Record<ScmTone, string | undefined>> = {
  modified: css.toneModified, added: css.toneAdded, deleted: css.toneDeleted, conflicted: css.toneConflicted,
}

/** Keys the tree resolves through {@link treeMove}. */
const MOVE_KEYS = new Set<string>(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'])

/**
 * Whether a key belongs to the tree's navigation set.
 * @param key - the pressed key.
 * @returns true for the keys {@link treeMove} answers.
 */
function isMoveKey(key: string): key is ScmTreeKey {
  return MOVE_KEYS.has(key)
}

/** An open context menu. */
interface OpenMenu {
  readonly x: number
  readonly y: number
  readonly actions: readonly ScmRowAction[]
  /** The row to give focus back to. */
  readonly key: string
}

/** A row's context menu at a page position; Escape, a pick or a click elsewhere closes it. */
function RowMenu({ menu, onClose }: { readonly menu: OpenMenu; readonly onClose: (refocus: boolean) => void }): ReactNode {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const away = (event: Event): void => {
      if (ref.current?.contains(event.target as Node) === true) return
      onClose(false)
    }
    document.addEventListener('pointerdown', away, true)
    ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    return () => { document.removeEventListener('pointerdown', away, true) }
  }, [onClose])
  const onKeyDown = (event: KeyboardEvent): void => {
    const items = [...ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []]
    const at = items.findIndex(item => item === document.activeElement)
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      onClose(true)
    } else if (step !== 0 && items.length > 0) {
      event.preventDefault()
      items[(at + step + items.length) % items.length]?.focus()
    }
  }
  return (
    <MenuSurface ref={ref} compact className={css.menu} role="menu" style={{ left: menu.x, top: menu.y }} onKeyDown={onKeyDown}
      data-scm-menu>
      {menu.actions.map(action => (
        <div key={action.id} className={css.menuEntry}>
          {action.separatorBefore === true && <hr className={css.menuSeparator} />}
          <button type="button" role="menuitem" disabled={action.disabled} data-scm-menu-item={action.id}
            className={action.danger === true ? css.menuDanger : css.menuItem}
            onClick={() => {
              onClose(true)
              action.run()
            }}>{action.label}</button>
        </div>
      ))}
    </MenuSurface>
  )
}

/** A container row's disclosure glyph. */
function Chevron({ expanded }: { readonly expanded: boolean }): ReactNode {
  return expanded ? <IconChevronDownOutlineRegular className={css.chevron} /> : <IconChevronRightOutlineRegular className={css.chevron} />
}

/** The status letter with its spelled-out tooltip. */
function Letter({ row, t }: { readonly row: Extract<ScmRow, { kind: 'file' }>; readonly t: T }): ReactNode {
  const { status } = row.entry
  return <span className={clsx(css.letter, TONE_CLASS[SCM_TONES[status]])} title={t(`status.${status}`)}>{SCM_LETTERS[status]}</span>
}

/**
 * Draw the rows as a tree.
 * @param props - the visible rows, the view mode, the owner's handlers, and copy.
 * @param props.rows - the visible rows in order.
 * @param props.mode - list or tree, which decides whether file rows show their folder.
 * @param props.handlers - open, toggle and the row actions.
 * @param props.t - namespace-bound translate.
 * @returns the tree.
 */
export function ScmTree({ rows, mode, handlers, t }: {
  readonly rows: readonly ScmRow[]
  readonly mode: ScmViewMode
  readonly handlers: ScmTreeHandlers
  readonly t: T
}): ReactNode {
  const [focused, setFocused] = useState<string | undefined>()
  const [menu, setMenu] = useState<OpenMenu | undefined>()
  const tree = useRef<HTMLDivElement | null>(null)
  // The tab stop stays on a visible row: the focused one, or the first after a refresh removed it.
  const current = rows.some(row => row.key === focused) ? focused : rows[0]?.key
  const focusRow = useCallback((key: string): void => {
    setFocused(key)
    const rowsInTree = tree.current?.querySelectorAll<HTMLElement>('[data-scm-key]') ?? []
    for (const row of rowsInTree) if (row.dataset.scmKey === key) row.focus()
  }, [])
  const closeMenu = useCallback((refocus: boolean): void => {
    setMenu((open) => {
      if (refocus && open !== undefined) queueMicrotask(() => { focusRow(open.key) })
      return undefined
    })
  }, [focusRow])
  const runById = (row: ScmRow, id: string | undefined): boolean => {
    const action = id === undefined ? undefined : handlers.actionsOf(row).find(item => item.id === id && item.disabled !== true)
    action?.run()
    return action !== undefined
  }
  const openMenu = (row: ScmRow, x: number, y: number): void => {
    const actions = handlers.actionsOf(row)
    if (actions.length > 0) setMenu({ x, y, actions, key: row.key })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, row: ScmRow): void => {
    if (event.target !== event.currentTarget) return
    if (isMoveKey(event.key)) {
      event.preventDefault()
      const move = treeMove(rows, row.key, event.key)
      if (move.kind === 'focus') focusRow(move.key)
      else if (move.kind === 'toggle') handlers.onToggle(move.key)
      return
    }
    let handled = true
    if (event.key === 'Enter') {
      if (row.kind === 'file') handlers.onOpen(row)
      else handlers.onToggle(row.key)
    } else if (event.key === ' ') {
      handled = runById(row, handlers.spaceAction?.(row))
    } else if (event.key === 'Delete') {
      handled = runById(row, handlers.deleteAction?.(row))
    } else if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      const box = event.currentTarget.getBoundingClientRect()
      openMenu(row, box.left + 24, box.bottom)
    } else {
      handled = false
    }
    if (handled) event.preventDefault()
  }
  return (
    <div ref={tree} role="tree" aria-label={t('tree.label')} className={css.tree} data-scm-tree={mode}>
      {rows.map((row) => {
        const actions = handlers.actionsOf(row).filter(action => action.inline === true)
        const indent = { '--scm-level': String(row.level - 1) } as CSSProperties
        const common = {
          role: 'treeitem',
          'aria-level': row.level,
          tabIndex: row.key === current ? 0 : -1,
          'data-scm-key': row.key,
          style: indent,
          onFocus: () => { setFocused(row.key) },
          onKeyDown: (event: KeyboardEvent<HTMLElement>) => { onKeyDown(event, row) },
          onContextMenu: (event: MouseEvent) => {
            event.preventDefault()
            focusRow(row.key)
            openMenu(row, event.clientX, event.clientY)
          },
        } as const
        const inline = actions.length > 0 && (
          <span className={css.inlineActions}>
            {actions.map(action => (
              <button key={action.id} type="button" tabIndex={-1} className={css.rowAction} disabled={action.disabled}
                title={action.label} aria-label={action.label} data-scm-action={action.id}
                onClick={(event) => {
                  event.stopPropagation()
                  action.run()
                }}>
                {action.icon}
              </button>
            ))}
          </span>
        )
        if (row.kind === 'group') {
          const label = t(`group.${row.group}`)
          return (
            <div key={row.key} {...common} aria-expanded={row.expanded} className={clsx(css.treeRow, css.groupRow)}
              aria-label={t('group.label', { group: label, count: String(row.entries.length) })} data-scm-group={row.group}
              onClick={() => { handlers.onToggle(row.key) }}>
              <Chevron expanded={row.expanded} />
              <span className={css.groupTitle}>{label}</span>
              {inline}
              <span className={css.count} title={t('group.count', { count: String(row.entries.length) })}>{row.entries.length}</span>
            </div>
          )
        }
        if (row.kind === 'folder') {
          return (
            <div key={row.key} {...common} aria-expanded={row.expanded} className={css.treeRow} title={row.path}
              aria-label={t('folder.label', { folder: row.path, count: String(row.entries.length) })} data-scm-folder={row.path}
              onClick={() => { handlers.onToggle(row.key) }}>
              <Chevron expanded={row.expanded} />
              <FileTypeIcon kind="folder" size={16} className={css.fileIcon} />
              <span className={css.name}>{row.name}</span>
              {inline}
            </div>
          )
        }
        const { entry } = row
        const { name, directory } = splitPath(entry.path)
        const tone = TONE_CLASS[SCM_TONES[entry.status]]
        const title = [entry.path, entry.origPath === undefined ? undefined : t('row.renamedFrom', { path: entry.origPath }),
          entry.submodule === true ? t('row.submodule') : undefined].filter(part => part !== undefined).join('\n')
        return (
          <div key={row.key} {...common} className={clsx(css.treeRow, css.fileRow)} title={title}
            aria-label={t('row.label', { file: entry.path, status: t(`status.${entry.status}`), group: t(`group.${row.group}`) })}
            data-scm-entry={entry.status} data-scm-path={entry.path}
            onClick={() => { handlers.onOpen(row) }}>
            <FileTypeIcon kind={entry.submodule === true ? 'folder' : classifyFileType(name)} size={16} className={css.fileIcon} />
            <span className={clsx(css.name, tone, entry.status === 'deleted' && css.deletedName)}>{name}</span>
            {mode === 'list' && directory !== '' && <span className={css.directory}>{directory}</span>}
            {entry.origPath !== undefined && (
              <span className={css.directory}>{t('row.renamedArrow', { path: entry.origPath })}</span>
            )}
            {inline}
            <Letter row={row} t={t} />
          </div>
        )
      })}
      {menu !== undefined && (
        <RowMenu menu={menu} onClose={closeMenu} />
      )}
    </div>
  )
}
