/**
 * Second main seat of the split view (specs/client/0011, specs/client/0014):
 * up to three panes beside the main one, each with a compact header (pane
 * number, Session title, close control) and the shared Conversation content
 * bound to its Session through an explicit SessionProvider. The frame lays the
 * seat out beside the main pane; the dividers resize every pane through the
 * owner's `setRatio` and the injected `setSplitSizes`, with ui-dockkit's
 * divider arithmetic.
 */
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import type { SessionListState, SessionReference } from '@squidharness/squid-api-session-controller/client'
import type { ConversationViewsProps } from '@squidharness/squid-client-ui-conversation/client'
import type {
  HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime, SnapshotSelectorHook,
} from '@squidharness/squid-client-ui-slots'
import type { SessionSplitView } from '../navigation.ts'
import { paneShares, resizePanes } from './model.ts'
import css from './SplitSessionSeat.module.css'

/** Keyboard resize step, as a share of the main area. */
const KEY_STEP = 0.05

/** Focus targets inside a pane, the composer first. */
const COMPOSER = '[contenteditable="true"], textarea'

/** Split source and pane actions supplied by the registration. */
export interface SplitSessionSeatInjected {
  hooks: { split: HostObservable<SessionSplitView> }
  /**
   * Close one pane; its tab stays open.
   * @param pane - pane number: 1 is the first pane beside the main one.
   */
  closePane: (pane: number) => void
  /**
   * Focus one pane.
   * @param pane - pane number: 1 is the first pane beside the main one.
   */
  focusPane: (pane: number) => void
  /**
   * Resize the panes beside the main one.
   * @param sizes - shares within the seat, one per pane.
   */
  setSplitSizes: (sizes: readonly number[]) => void
  /** Smallest share of the main area any pane keeps while a divider moves. */
  minRatio: number
}

/** Full props of the second main seat. */
export type SplitSessionSeatProps =
  PropsRuntime<'main.secondary'>
  & PropsRenderSlots<'main.secondary.conversation'>
  & PropsLocale<'workspace'>
  & InjectFace<SplitSessionSeatInjected>

/**
 * Render the panes beside the main one. On a narrow frame (`solo`) only the
 * focused pane renders, without dividers or a focus rule. Keyboard focus
 * follows the focused pane: a pane focused from elsewhere (a tab, a drop,
 * opening to the side) takes it unless it already holds it.
 * @param props - split geometry, the split source, pane actions, and localized copy.
 * @returns the seat, or nothing while no pane is shown beside the main one.
 */
export function SplitSessionSeat({
  ratio, solo, setRatio, useSplit, useSessions, closePane, focusPane, setSplitSizes, minRatio, renderSlot, SessionProvider, t,
}: SplitSessionSeatProps) {
  const references = useSplit(state => state.references)
  const focused = useSplit(state => state.focused)
  const sizes = useSplit(state => state.sizes)
  const rowRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (focused === 0) return
    const pane = rowRef.current?.querySelector<HTMLElement>(`[data-split-pane="${String(focused)}"]`)
    if (pane === null || pane === undefined || pane.contains(document.activeElement)) return
    ;(pane.querySelector<HTMLElement>(COMPOSER) ?? pane).focus()
  }, [focused, references])
  if (references.length === 0) return null
  const shares = paneShares(ratio, sizes)
  const resize = (from: { ratio: number; sizes: readonly number[] }, index: number, delta: number) => {
    const next = resizePanes(from.ratio, from.sizes, index, delta, minRatio)
    setRatio(next.ratio)
    setSplitSizes(next.sizes)
  }
  return (
    <div ref={rowRef} className={css.seat} data-split-seat="">
      {references.map((reference, index) => {
        const pane = index + 1
        if (solo && pane !== focused) return null
        return (
          <Fragment key={reference.sessionId}>
            {!solo && (
              <SplitDivider
                index={index}
                position={shares.slice(0, pane).reduce((sum, share) => sum + share, 0)}
                from={{ ratio, sizes }}
                resize={resize}
                label={t('split.divider')}
              />
            )}
            <SplitPane
              reference={reference}
              pane={pane}
              focused={!solo && pane === focused}
              grow={solo ? undefined : sizes[index]}
              useSessions={useSessions}
              focus={() => { focusPane(pane) }}
              close={() => { closePane(pane) }}
              t={t}
            >
              <SessionProvider session={reference}>
                {renderSlot('main.secondary.conversation', {})}
              </SessionProvider>
            </SplitPane>
          </Fragment>
        )
      })}
    </div>
  )
}

/** One pane beside the main one: header and Conversation body. */
function SplitPane({ reference, pane, focused, grow, useSessions, focus, close, t, children }: {
  reference: SessionReference
  pane: number
  focused: boolean
  grow: number | undefined
  useSessions: SnapshotSelectorHook<SessionListState>
  focus: () => void
  close: () => void
  t: SplitSessionSeatProps['t']
  children: ReactNode
}) {
  const title = useSessions((state) => {
    const summary = state.byId[reference.sessionId]
    return summary === undefined ? undefined : summary.blank ? t('tabs.new') : summary.displayTitle
  })
  return (
    <section
      className={css.column}
      aria-label={t('split.pane', { n: pane + 1 })}
      data-split-pane={pane}
      data-focused={focused || undefined}
      tabIndex={-1}
      style={grow === undefined ? undefined : { flexGrow: grow }}
      onFocusCapture={focus}
      onPointerDownCapture={focus}
    >
      <header className={css.header}>
        <span className={css.index} aria-hidden="true">{pane + 1}</span>
        <span className={css.title}>{title ?? reference.sessionId}</span>
        <button type="button" className={css.close} aria-label={t('split.close')} title={t('split.close')} onClick={close}>
          ×
        </button>
      </header>
      <div className={css.body}>{children}</div>
    </section>
  )
}

/**
 * The vertical divider before one pane: pointer drag and arrow keys. Pointer
 * travel is converted to a share of the main row's width; every pane keeps the
 * split minimum.
 */
function SplitDivider({ index, position, from, resize, label }: {
  /** Pane before the divider: 0 is the main pane. */
  index: number
  /** The divider's offset as a share of the main area. */
  position: number
  from: { ratio: number; sizes: readonly number[] }
  resize: (from: { ratio: number; sizes: readonly number[] }, index: number, delta: number) => void
  label: string
}) {
  const drag = useRef<{ pointerId: number; x: number; width: number; from: { ratio: number; sizes: readonly number[] } } | null>(null)
  const [dragging, setDragging] = useState(false)
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current !== null) return
    const row = event.currentTarget.closest('[data-main-split]')
    const width = row?.getBoundingClientRect().width ?? 0
    if (width <= 0) return
    drag.current = { pointerId: event.pointerId, x: event.clientX, width, from }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current
    if (start?.pointerId !== event.pointerId) return
    resize(start.from, index, (event.clientX - start.x) / start.width)
  }
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    setDragging(false)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') resize(from, index, -KEY_STEP)
    else if (event.key === 'ArrowRight') resize(from, index, KEY_STEP)
    else if (event.key === 'Home') resize(from, index, -1)
    else if (event.key === 'End') resize(from, index, 1)
    else return
    event.preventDefault()
  }
  return (
    <div
      className={css.divider}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(position * 100)}
      tabIndex={0}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={onPointerEnd}
      onKeyDown={onKeyDown}
    />
  )
}

/** Fixed Chat selection used by the split panes' Conversation. */
export function SplitConversationView(props: ConversationViewsProps) {
  return <>{props.renderSlot('conversation.session', { view: 'chat' })}</>
}

/** Props of a split pane's Conversation host. */
export type SplitConversationProps = PropsRuntime<'main.secondary.conversation'> & PropsRenderFactories

const CONTENT_SLOTS = { views: SplitConversationView }

/**
 * Render the shared Conversation content for a split pane's Session, with the
 * main panel's phase rules (settling while a non-blank history loads, hero
 * for a blank Session).
 * @param props - Session-scoped hooks and the Factory renderer.
 * @returns the Conversation content.
 */
export function SplitConversation({
  sessionId, useSession, useConversation, useSessions, renderFactorySlot,
}: SplitConversationProps) {
  const session = useSession(value => value)
  const conversation = useConversation(value => value)
  const active = conversation.activeTargets.size > 0
    || (!session.blank && !session.awaitingFirstTurn)
    || session.running
  const shellPhase = active ? 'active' : session.promptAttempted ? 'engaging' : 'blank'
  const summaryBlank = useSessions(state => state.byId[sessionId]?.blank)
  const parentAvailabilityPending = session.subagent?.address.mode === 'continuable'
    && session.subagent.parentAvailable === undefined
  const settling = (shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true)
    || parentAvailabilityPending
  const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true)
  const phase = settling ? 'settling' : hero ? 'hero' : 'active'
  return renderFactorySlot('conversation.content', { variant: 'main', phase, hero }, { slots: CONTENT_SLOTS })
}
