/**
 * Header pill listing the running direct subagents of the shown Session
 * (specs/client/0012): `[⠋ 3 agents]` on the shared spinner, a labelled list
 * on hover or click with each subagent's name, model and effort, and a row
 * that opens its conversation. Nothing renders while no subagent runs.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import type { SessionListState } from '@squidharness/squid-api-session-controller/client'
import type { SessionStatusSnapshot } from '@squidharness/squid-client-ui-session/client'
import type { SessionId } from '@squidharness/squid-session/types'
import { MenuSurface, StateDot } from '@squidharness/squid-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { SubagentCatalogInjected } from './SubagentHeaderLineage.tsx'
import type { NS } from './locales.ts'
import css from './SubagentActivityPill.module.css'

/** Full props of the header activity pill. */
export type SubagentActivityPillProps =
  PropsRuntime<'conversation.session.header.actions'>
  & Pick<SubagentCatalogInjected, 'openChild'>
  & PropsLocale<typeof NS>

/** One running direct subagent as the pill lists it. */
export interface RunningSubagent {
  readonly id: SessionId
  readonly name: string
  readonly mode: 'one-shot' | 'continuable' | 'unknown' | 'external'
  readonly model: string | undefined
  readonly effort: string | undefined
}

/**
 * Running direct children of one Session, in catalog order. Running state
 * prefers the live status and falls back to the list row, the same rule the
 * sidebar's `runningSubagentCount` uses; model and effort come from each
 * child's durable model-selection projection when it is loaded.
 * @param list - Session list snapshot.
 * @param statuses - unified Session status snapshot.
 * @param parentId - Session whose direct catalog is read.
 * @returns the running children.
 */
export function runningSubagents(
  list: SessionListState,
  statuses: SessionStatusSnapshot,
  parentId: SessionId,
): RunningSubagent[] {
  const entries = list.projectionsBySession[parentId]?.values.subagentCatalog ?? []
  return entries.flatMap((entry) => {
    const summary = list.byId[entry.id]
    if ((statuses.get(entry.id)?.running ?? summary?.running) !== true) return []
    const selection = summary?.projectionValues?.modelSelection
    const route = selection?.lastUsed ?? selection?.next ?? undefined
    return [{
      id: entry.id,
      name: entry.label ?? summary?.displayTitle ?? entry.id,
      mode: entry.mode,
      model: route?.model,
      effort: route?.reasoningEffort,
    }]
  })
}

const MENU_MARGIN = 16
const MENU_WIDTH = 280

function menuPosition(trigger: HTMLElement): CSSProperties {
  const rect = trigger.getBoundingClientRect()
  const width = Math.min(MENU_WIDTH, window.innerWidth - MENU_MARGIN * 2)
  return {
    top: rect.bottom + 4,
    left: Math.min(Math.max(MENU_MARGIN, rect.left), window.innerWidth - width - MENU_MARGIN),
  }
}

/**
 * Render the running-subagent pill of the header actions band.
 * @param props - Session standard props, the open action and the translator.
 * @returns the pill, or null while no direct subagent runs.
 */
export function SubagentActivityPill({ sessionId, useSessions, useSessionStatus, openChild, t }: SubagentActivityPillProps) {
  const list = useSessions(state => state)
  const statuses = useSessionStatus(state => state)
  const running = useMemo(() => runningSubagents(list, statuses, sessionId), [list, statuses, sessionId])
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<CSSProperties>()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLSpanElement>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pinned = useRef(false)
  const count = running.length

  const cancelHover = (): void => {
    if (hoverTimer.current !== undefined) clearTimeout(hoverTimer.current)
    hoverTimer.current = undefined
  }
  const changeOpen = (next: boolean, restoreFocus = false): void => {
    cancelHover()
    if (next) {
      const trigger = triggerRef.current
      /* v8 ignore next -- a queued hover callback can outlive the trigger */
      if (trigger === null) return
      setPosition(menuPosition(trigger))
    } else {
      pinned.current = false
    }
    setOpen(next)
    if (restoreFocus) queueMicrotask(() => { triggerRef.current?.focus() })
  }
  const hoverOpen = (): void => {
    cancelHover()
    if (open) return
    hoverTimer.current = setTimeout(() => { changeOpen(true) }, 150)
  }
  const hoverClose = (): void => {
    cancelHover()
    if (pinned.current) return
    hoverTimer.current = setTimeout(() => { changeOpen(false) }, 120)
  }

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent): void => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)
        && !menuRef.current?.contains(event.target)) changeOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => { document.removeEventListener('pointerdown', outside) }
  }, [open])
  useEffect(() => () => { cancelHover() }, [])
  useEffect(() => {
    if (count === 0 && open) changeOpen(false)
  }, [count, open])

  if (count === 0) return null

  // The rows are read only from menu and post-open handlers, after the menu mounted.
  /* v8 ignore next */
  const items = (): HTMLElement[] => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('button') ?? [])
  const focusAt = (index: number): void => {
    const list = items()
    list[(index + list.length) % list.length]?.focus()
  }
  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const list = items()
    const index = list.indexOf(document.activeElement as HTMLElement)
    if (event.key === 'Escape') { event.preventDefault(); changeOpen(false, true) }
    else if (event.key === 'ArrowDown') { event.preventDefault(); focusAt(index + 1) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); focusAt(index < 0 ? -1 : index - 1) }
    else if (event.key === 'Home') { event.preventDefault(); focusAt(0) }
    else if (event.key === 'End') { event.preventDefault(); focusAt(-1) }
  }
  const countLabel = t(count === 1 ? 'pill.aria.one' : 'pill.aria.other', { count })

  return (
    <span ref={rootRef} className={css.root} data-subagent-activity onMouseEnter={hoverOpen} onMouseLeave={hoverClose}>
      <button
        ref={triggerRef}
        type="button"
        className={css.pill}
        aria-label={countLabel}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => {
          if (open && pinned.current) { changeOpen(false); return }
          pinned.current = true
          if (!open) changeOpen(true)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) { event.preventDefault(); changeOpen(false) }
          if (event.key !== 'ArrowDown') return
          event.preventDefault()
          pinned.current = true
          if (!open) changeOpen(true)
          queueMicrotask(() => { focusAt(0) })
        }}
      >
        <span className={css.bracket} aria-hidden="true">[</span>
        <StateDot state="ongoing" size={12} />
        <span className={css.count} aria-hidden="true">{count}</span>
        <span className={css.noun} aria-hidden="true">{t(count === 1 ? 'pill.noun.one' : 'pill.noun.other')}</span>
        <span className={css.bracket} aria-hidden="true">]</span>
      </button>
      {open && createPortal((
        <MenuSurface
          ref={menuRef}
          compact
          className={css.menu}
          style={position}
          onMouseEnter={cancelHover}
          onMouseLeave={hoverClose}
          onKeyDown={onMenuKey}
        >
          <ul className={css.list} aria-label={t('pill.list.aria')}>
            {running.map((agent) => {
              const route = [agent.model ?? t('pill.model.unknown'), agent.effort].filter(value => value !== undefined).join(' · ')
              const external = agent.mode === 'external'
              return (
                <li key={agent.id} className={css.item}>
                  <button
                    type="button"
                    className={css.row}
                    disabled={external}
                    aria-label={t('pill.open.aria', { name: agent.name, route })}
                    onClick={() => {
                      /* v8 ignore next -- the external row is a disabled button; the check narrows the address mode */
                      if (agent.mode === 'external') return
                      openChild({ parentSessionId: sessionId, childSessionId: agent.id, mode: agent.mode })
                      changeOpen(false)
                    }}
                  >
                    <span className={css.dot}><StateDot state="ongoing" size={12} /></span>
                    <span className={css.name}>{agent.name}</span>
                    <span className={css.route}>{route}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </MenuSurface>
      ), document.body)}
    </span>
  )
}
