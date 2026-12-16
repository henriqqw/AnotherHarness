/**
 * Second main seat of the split view (specs/client/0011): the divider, a
 * compact header with the Session title and a close control, and the shared
 * Conversation content bound to the second Session through an explicit
 * SessionProvider. The frame lays the seat out; the divider resizes it
 * through the owner's `setRatio`, with ui-dockkit's divider arithmetic.
 */
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { clampSizes, dividerSizes } from '@squidharness/squid-client-ui-dockkit'
import type { ConversationViewsProps } from '@squidharness/squid-client-ui-conversation/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { SessionSplitView } from '../navigation.ts'
import css from './SplitSessionSeat.module.css'

/** Keyboard resize step, as a share of the centre column. */
const KEY_STEP = 0.05

/** Split source and close action supplied by the registration. */
export interface SplitSessionSeatInjected {
  hooks: { split: HostObservable<SessionSplitView> }
  /** Close the second Session; its tab stays open. */
  closeSplit: () => void
}

/** Full props of the second main seat. */
export type SplitSessionSeatProps =
  PropsRuntime<'main.secondary'>
  & PropsRenderSlots<'main.secondary.conversation'>
  & PropsLocale<'workspace'>
  & InjectFace<SplitSessionSeatInjected>

/**
 * Render the second Session beside the main one.
 * @param props - split geometry, the split source, and localized copy.
 * @returns the seat, or nothing while no second Session is shown.
 */
export function SplitSessionSeat({
  ratio, solo, setRatio, useSplit, useSessions, closeSplit, renderSlot, SessionProvider, t,
}: SplitSessionSeatProps) {
  const reference = useSplit(state => state.reference)
  const title = useSessions((state) => {
    const summary = reference === undefined ? undefined : state.byId[reference.sessionId]
    return summary === undefined ? undefined : summary.blank ? t('tabs.new') : summary.displayTitle
  })
  if (reference === undefined) return null
  return (
    <div className={css.seat} data-split-seat="">
      {!solo && <SplitDivider ratio={ratio} setRatio={setRatio} label={t('split.divider')} />}
      <section className={css.column} aria-label={t('split.pane')}>
        <header className={css.header}>
          <span className={css.title}>{title ?? reference.sessionId}</span>
          <button type="button" className={css.close} aria-label={t('split.close')} title={t('split.close')} onClick={closeSplit}>
            ×
          </button>
        </header>
        <div className={css.body}>
          <SessionProvider session={reference}>
            {renderSlot('main.secondary.conversation', {})}
          </SessionProvider>
        </div>
      </section>
    </div>
  )
}

/**
 * The vertical divider between the two sides: pointer drag and arrow keys.
 * Pointer travel is converted to a share of the split row's width.
 */
function SplitDivider({ ratio, setRatio, label }: { ratio: number; setRatio: (ratio: number) => void; label: string }) {
  const drag = useRef<{ pointerId: number; x: number; ratio: number; width: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const move = (to: number) => {
    const [primary] = clampSizes(dividerSizes([ratio, 1 - ratio], 0, to - ratio))
    /* v8 ignore next -- clampSizes returns one share per input share */
    setRatio(primary ?? ratio)
  }
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current !== null) return
    const row = event.currentTarget.closest('[data-main-split]')
    const width = row?.getBoundingClientRect().width ?? 0
    if (width <= 0) return
    drag.current = { pointerId: event.pointerId, x: event.clientX, ratio, width }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current
    if (start?.pointerId !== event.pointerId) return
    const [primary] = clampSizes(dividerSizes([start.ratio, 1 - start.ratio], 0, (event.clientX - start.x) / start.width))
    /* v8 ignore next -- clampSizes returns one share per input share */
    setRatio(primary ?? start.ratio)
  }
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    setDragging(false)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') move(ratio - KEY_STEP)
    else if (event.key === 'ArrowRight') move(ratio + KEY_STEP)
    else if (event.key === 'Home') move(0)
    else if (event.key === 'End') move(1)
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
      aria-valuenow={Math.round(ratio * 100)}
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

/** Fixed Chat selection used by the second seat's Conversation. */
export function SplitConversationView(props: ConversationViewsProps) {
  return <>{props.renderSlot('conversation.session', { view: 'chat' })}</>
}

/** Props of the second Session's Conversation host. */
export type SplitConversationProps = PropsRuntime<'main.secondary.conversation'> & PropsRenderFactories

const CONTENT_SLOTS = { views: SplitConversationView }

/**
 * Render the shared Conversation content for the second Session, with the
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
