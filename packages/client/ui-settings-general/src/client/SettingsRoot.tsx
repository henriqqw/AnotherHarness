/**
 * Settings shell root: the sidebar-foot trigger row plus the centered modal
 * panel with the grouped section nav, its search field, and the page column.
 * The shell is a pure composition face — slot-owned text (trigger label,
 * panel title, close label, sections) arrives from registrants through slots;
 * accessible names resolve from localized content (trigger: shell locale;
 * dialog: aria-labelledby the title node; close: visually-hidden slot text).
 * Modal open state, the active section id, and pending deep links belong to
 * the declared owner store; the onboarding coordinator mounts exactly one
 * ordered registrant while the sessions-derived empty-Hero fact is active.
 * Visible dialog chrome belongs to the step, so a mounted-but-deciding step
 * paints nothing here.
 *
 * The shell also owns the shared save model: the "Saved" toast an
 * instant-apply control asks for, and the unsaved-changes guard a form with a
 * Discard/Save footer reports into, which marks the page and asks before any
 * navigation leaves it.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import {
  Button, ConnectionIndicator, EmptyState, Input, Modal, Toast, Tooltip, useModalLayer,
  IconAgentPresetOutlineMedium, IconArchiveOutlineMedium, IconCloseOutlineRegular, IconDataOutlineMedium,
  IconGaugeOutlineMedium, IconPersonalizationOutlineMedium, IconSearchOutlineRegular, IconSettingsOutlineMedium,
  IconSkillOutlineMedium, IconUserOutlineMedium,
} from '@squidharness/squid-client-ui-primitives'
import type { ConnectionIndicatorState } from '@squidharness/squid-client-ui-primitives'
import type { SettingsNavGroup } from '@squidharness/squid-client-ui-settings/client'
import type { SettingsRootComponentProps, SettingsSectionRow } from './shell-contract.ts'
import { searchSettings, type SettingsSearchEntry } from './search.ts'
import type { SettingsShellRequest } from './shell-store.ts'
import css from './SettingsRoot.module.css'
import { DesktopUpdateIndicator } from './DesktopUpdateIndicator.tsx'

const RECOVERY_CONFIRMATION_MS = 2_000

/** Minimum visible time for the connecting pill; shorter attempts read as flicker. */
const CONNECTING_MIN_VISIBLE_MS = 800

/** How long a row reached through search or a deep link stays highlighted. */
const HIGHLIGHT_MS = 1_600

/** How long a deep link waits for its page to render the anchored row. */
const ANCHOR_WAIT_MS = 5_000

/** Nav groups in display order. */
const NAV_GROUPS: readonly SettingsNavGroup[] = ['general', 'ai', 'extensions', 'data']

/** Nav glyph by section id; unknown ids fall back to the settings gear. */
function navIcon(id: string) {
  if (id === 'account') return <IconUserOutlineMedium className={css.navIcon} size={16} />
  if (id === 'models') return <IconDataOutlineMedium className={css.navIcon} size={16} />
  if (id === 'agent-presets') return <IconAgentPresetOutlineMedium className={css.navIcon} size={16} />
  if (id === 'skills') return <IconSkillOutlineMedium className={css.navIcon} size={16} />
  if (id === 'plugins') return <IconPersonalizationOutlineMedium className={css.navIcon} size={16} />
  if (id === 'usage') return <IconGaugeOutlineMedium className={css.navIcon} size={16} />
  if (id === 'archived-sessions') return <IconArchiveOutlineMedium className={css.navIcon} size={16} />
  return <IconSettingsOutlineMedium className={css.navIcon} size={16} />
}

/**
 * Find a page's anchored row and the element to scroll: a row whose anchor
 * sits on a box-less wrapper (`display: contents`) scrolls its first child.
 */
function anchoredRow(root: HTMLElement, anchor: string): Element | undefined {
  const row = [...root.querySelectorAll('[data-settings-row]')].find(node => node.getAttribute('data-settings-row') === anchor)
  if (row === undefined) return undefined
  return getComputedStyle(row).display === 'contents' ? row.firstElementChild ?? row : row
}

type PanelProps = {
  rows: readonly SettingsSectionRow[]
  attention: ReadonlySet<string>
  searchIndex: () => readonly SettingsSearchEntry[]
  renderSlot: SettingsRootComponentProps['renderSlot']
  t: SettingsRootComponentProps['t']
  activeId: string | undefined
  anchor: string | undefined
  request: SettingsShellRequest | undefined
  actions: SettingsRootComponentProps['actions']
  onClose: () => void
}

/**
 * Body-portaled modal layer: full-viewport mask + centered panel. Close paths: the
 * header button, a mask click, and document-level Escape (mounted only while
 * open, so the listener lifetime is the panel's). Every path that leaves the
 * active page asks first while that page reports unsaved changes.
 */
function SettingsPanel({ rows, attention, searchIndex, renderSlot, t, activeId, anchor, request, actions, onClose }: PanelProps) {
  // Entries can unmount underneath the requested id, so the render-time
  // projection falls back to the first row when the id is gone.
  const active = rows.find(r => r.id === activeId)?.id ?? rows[0]?.id
  const titleId = useId()
  const groupId = useId()
  const [query, setQuery] = useState('')
  const [unsavedId, setUnsavedId] = useState<string | undefined>()
  const [leaving, setLeaving] = useState<(() => void) | undefined>()
  const [savedShow, setSavedShow] = useState(0)
  const options = useRef<HTMLDivElement>(null)
  const highlightTimers = useRef(new Set<number>())

  /** Run a navigation now, or after the user agrees to discard unsaved changes. */
  const guard = (go: () => void): void => {
    if (unsavedId === undefined) go()
    else setLeaving(() => go)
  }
  const guardRef = useRef(guard)
  guardRef.current = guard
  const requestClose = (): void => { guard(onClose) }

  const panel = useRef<HTMLDivElement>(null)
  useModalLayer(panel, true, requestClose)

  // Deep links arrive through the store; a link to another page asks first
  // while the open page holds unsaved changes.
  useEffect(() => {
    if (request === undefined) return
    actions.consumeRequest()
    if (request.section === active) actions.show(request)
    else guardRef.current(() => { actions.show(request) })
  }, [request, active, actions])

  // Scroll the anchored row into view and highlight it, waiting for a page
  // that renders its rows after mount.
  useEffect(() => {
    const root = options.current
    if (anchor === undefined || root === null) return
    const reveal = (): boolean => {
      const row = anchoredRow(root, anchor)
      if (row === undefined) return false
      row.scrollIntoView({ block: 'center' })
      row.setAttribute('data-settings-highlight', '')
      const timer = window.setTimeout(() => {
        row.removeAttribute('data-settings-highlight')
        highlightTimers.current.delete(timer)
      }, HIGHLIGHT_MS)
      highlightTimers.current.add(timer)
      actions.clearAnchor()
      return true
    }
    if (reveal()) return
    const observer = new MutationObserver(() => { if (reveal()) observer.disconnect() })
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-settings-row'] })
    const giveUp = window.setTimeout(() => { actions.clearAnchor() }, ANCHOR_WAIT_MS)
    return () => {
      observer.disconnect()
      window.clearTimeout(giveUp)
    }
  }, [anchor, active, actions])
  useEffect(() => {
    const timers = highlightTimers.current
    return () => { for (const timer of timers) window.clearTimeout(timer) }
  }, [])

  const setUnsaved = useCallback((unsaved: boolean) => {
    setUnsavedId(current => unsaved ? active : current === active ? undefined : current)
  }, [active])
  const saved = useCallback(() => { setSavedShow(count => count + 1) }, [])
  const results = useMemo(() => searchSettings(searchIndex(), query), [searchIndex, query])
  const searching = query.trim() !== ''

  const select = (id: string): void => {
    if (id !== active) guard(() => { actions.select(id) })
  }
  const choose = (entry: SettingsSearchEntry): void => {
    guard(() => {
      actions.show({ section: entry.section, anchor: entry.anchor })
      setQuery('')
    })
  }

  const cell = (row: SettingsSectionRow): ReactNode => (
    <button
      key={row.id}
      type="button"
      className={clsx(css.navCell, row.id === active && css.active)}
      aria-current={row.id === active ? 'true' : undefined}
      data-modal-autofocus={row.id === active ? '' : undefined}
      onClick={() => { select(row.id) }}
    >
      {navIcon(row.id)}
      <span className={css.navLabel}>{row.label}</span>
      {(attention.has(row.id) || unsavedId === row.id) && (
        <span className={css.dot} role="img" aria-label={t('nav.attention')} data-settings-attention="" />
      )}
    </button>
  )

  // Portalled beside #root like the Modal primitive: a covering surface mounted
  // inside the root would precede the columns' chrome in document order, so a
  // chrome row that declares window drag after it would override its subtraction.
  // Beside the root, base.css's `body > :not(#root)` rule subtracts it instead.
  return createPortal((
    <div className={css.overlay} role="presentation">
      <div className={css.mask} aria-hidden="true" onClick={requestClose} />
      <div ref={panel} tabIndex={-1} data-shortcut-modal="settings" className={css.panel} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <nav className={css.nav}>
          <div className={css.navTitle} id={titleId} tabIndex={-1}
            data-modal-autofocus={active === undefined ? '' : undefined}>{renderSlot('settings.header', {})}</div>
          <Input
            className={css.search}
            type="search"
            icon={<IconSearchOutlineRegular size={16} />}
            aria-label={t('search.label')}
            placeholder={t('search.placeholder')}
            value={query}
            onChange={(event) => { setQuery(event.target.value) }}
          />
          <div className={css.navList}>
            {searching
              ? results.length === 0
                ? <EmptyState title={t('search.empty')} />
                : (
                  <div className={css.group} role="group" aria-label={t('search.label')}>
                    {results.map(entry => (
                      <button
                        key={`${entry.section}|${entry.anchor ?? ''}|${entry.label}`}
                        type="button"
                        className={clsx(css.navCell, css.result)}
                        onClick={() => { choose(entry) }}
                      >
                        {navIcon(entry.section)}
                        <span className={css.resultText}>
                          <span className={css.navLabel}>{entry.label}</span>
                          {entry.anchor !== undefined && <span className={css.resultPage}>{entry.page}</span>}
                        </span>
                      </button>
                    ))}
                  </div>
                )
              : NAV_GROUPS.map((group) => {
                const members = rows.filter(row => row.group === group)
                if (members.length === 0) return null
                return (
                  <div key={group} className={css.group} role="group" aria-labelledby={`${groupId}-${group}`}>
                    <div id={`${groupId}-${group}`} className={css.groupLabel}>{t(`nav.group.${group}`)}</div>
                    {members.map(cell)}
                  </div>
                )
              })}
          </div>
        </nav>
        <div className={css.content}>
          <div className={css.header}>
            <div className={css.actions}>{renderSlot('settings.action', {})}</div>
            <button type="button" className={css.close} onClick={requestClose}>
              <IconCloseOutlineRegular size={14} />
              <span className={css.hiddenLabel}>{renderSlot('settings.close', {})}</span>
            </button>
          </div>
          <div className={css.options} ref={options}>
            {active !== undefined && renderSlot('settings.section', { close: requestClose, saved, setUnsaved }, { only: active })}
          </div>
        </div>
      </div>
      {savedShow > 0 && <Toast key={savedShow} text={t('saved')} tone="success" onDone={() => { setSavedShow(0) }} />}
      <Modal
        open={leaving !== undefined}
        title={t('leave.title')}
        description={t('leave.description')}
        closeLabel={t('close')}
        onClose={() => { setLeaving(undefined) }}
        footer={(
          <>
            <Button variant="outline" data-modal-autofocus="" onClick={() => { setLeaving(undefined) }}>{t('leave.keep')}</Button>
            <Button
              variant="primary"
              onClick={() => {
                const go = leaving
                setLeaving(undefined)
                setUnsavedId(undefined)
                go?.()
              }}
            >
              {t('leave.discard')}
            </Button>
          </>
        )}
      />
    </div>
  ), document.body)
}

/**
 * Render the settings trigger and panel.
 * @param props - composed slot props (contract/slots.ts).
 * @returns the settings shell element tree.
 */
export function SettingsRoot(props: SettingsRootComponentProps) {
  const {
    wide, reconnect, useConnectionState, useSections, useAttention, useOnboardingSteps, useSessions, renderSlot, t,
    useDesktopUpdate, openDesktopUpdate, useStore, actions, useShortcuts, searchIndex,
  } = props
  const { open, activeId, anchor, request } = useStore(state => state)
  const shortcut = useShortcuts(rows => rows.find(row => row.id === 'settings.open'))
  const { close, openSection } = actions
  const [requestedOnboarding, setRequestedOnboarding] = useState<string | undefined>()
  const [completedOnboarding, setCompletedOnboarding] = useState<ReadonlySet<string>>(() => new Set())
  const [showRecovery, setShowRecovery] = useState(false)
  const [holdConnecting, setHoldConnecting] = useState(false)
  const connectingShownAt = useRef<number | undefined>(undefined)

  // The ledger tick keeps the nav rows fresh: registrants re-register with
  // freshly localized text on locale change, and the trigger/header/close
  // seats re-render through their own outlets' subscriptions.
  const rows = useSections(s => s)
  const attention = useAttention(s => s)
  const desktopUpdate = useDesktopUpdate(state => state)
  const connectionState = useConnectionState(state => state)
  const previousConnectionState = useRef(connectionState)
  const onboardingSteps = useOnboardingSteps(s => s)
  const onboardingActive = useSessions((state) => {
    const main = Object.values(state.byId)
      .find(session => (session.retainedBy.mainView ?? 0) > 0)
    return state.phase === 'ready' && (main === undefined || main.blank)
  })
  const onboardingStep = requestedOnboarding !== undefined
    ? onboardingSteps.find(step => step.id === requestedOnboarding)
    : onboardingActive
      ? onboardingSteps.find(step => !completedOnboarding.has(step.id))
      : undefined

  useEffect(() => {
    if (onboardingActive) return
    setCompletedOnboarding(new Set())
  }, [onboardingActive])

  const onboardingStepSeen = useRef(onboardingStep)
  // An onboarding step owns the viewport and marks `#root` inert. The panel portals
  // beside `#root`, outside that mark, so a step that appears while the panel is open
  // takes the panel down rather than leaving it focusable behind the onboarding mask.
  useEffect(() => {
    const appeared = onboardingStepSeen.current === undefined && onboardingStep !== undefined
    onboardingStepSeen.current = onboardingStep
    if (appeared && open) close()
  }, [onboardingStep, open, close])

  useLayoutEffect(() => {
    const previous = previousConnectionState.current
    previousConnectionState.current = connectionState
    if (connectionState !== 'connected') {
      setShowRecovery(false)
      return
    }
    if (previous !== 'disconnected' && previous !== 'connecting') return
    setShowRecovery(true)
  }, [connectionState])

  // The confirmation window starts when the recovered pill becomes visible,
  // which the connecting minimum-visible hold can delay past the transition.
  useLayoutEffect(() => {
    if (!showRecovery || holdConnecting) return
    const timeout = window.setTimeout(() => { setShowRecovery(false) }, RECOVERY_CONFIRMATION_MS)
    return () => { window.clearTimeout(timeout) }
  }, [showRecovery, holdConnecting])

  useLayoutEffect(() => {
    if (connectionState === 'connecting') {
      connectingShownAt.current = Date.now()
      return
    }
    const shownAt = connectingShownAt.current
    if (shownAt === undefined) return
    connectingShownAt.current = undefined
    const remaining = CONNECTING_MIN_VISIBLE_MS - (Date.now() - shownAt)
    if (remaining <= 0) return
    setHoldConnecting(true)
    const timeout = window.setTimeout(() => { setHoldConnecting(false) }, remaining)
    return () => {
      window.clearTimeout(timeout)
      setHoldConnecting(false)
    }
  }, [connectionState])

  const completeOnboardingStep = useCallback((id: string) => {
    setRequestedOnboarding(undefined)
    setCompletedOnboarding((previous) => {
      if (previous.has(id)) return previous
      return new Set([...previous, id])
    })
  }, [])

  let connectionIndicator: ConnectionIndicatorState | undefined
  if (connectionState === 'connecting' || holdConnecting) {
    connectionIndicator = 'connecting'
  } else if (connectionState === 'disconnected') {
    connectionIndicator = 'disconnected'
  } else if (showRecovery) {
    connectionIndicator = 'recovered'
  }

  return (
    <>
      <div className={clsx(css.triggerRow, !wide && css.railRow)}>
        {renderSlot('settings.launcher', {
          wide, settingsOpen: open, openSettings: actions.open,
          ...(shortcut?.keys.length ? { settingsShortcut: { keys: shortcut.keys, aria: shortcut.aria } } : {}),
          openOnboarding: (id) => { close(); setRequestedOnboarding(id) },
        }, { fallback: <Tooltip disabled={open} label={t('trigger')} shortcutKeys={shortcut?.keys}>
          <button
            type="button"
            className={clsx(css.trigger, !wide && css.rail)}
            aria-label={t('trigger')}
            aria-keyshortcuts={shortcut?.aria}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => { actions.open() }}
          >
            {renderSlot('settings.trigger', { wide })}
          </button>
        </Tooltip> })}
        <ConnectionIndicator
          state={wide && desktopUpdate.presentation?.phase !== 'installing' ? connectionIndicator : undefined}
          disconnectedLabel={t('connection.error')}
          connectingLabel={t('connection.connecting')}
          recoveredLabel={t('connection.connected')}
          reconnectActionLabel={t('connection.reconnect')}
          restartActionLabel={t('connection.restart')}
          onReconnect={reconnect}
        />
        <DesktopUpdateIndicator wide={wide} hidden={connectionIndicator !== undefined && desktopUpdate.presentation?.phase !== 'installing'}
          t={t} view={desktopUpdate} onOpen={openDesktopUpdate} />
      </div>
      {open && (
        <SettingsPanel
          rows={rows}
          attention={attention}
          searchIndex={searchIndex}
          renderSlot={renderSlot}
          t={t}
          activeId={activeId}
          anchor={anchor}
          request={request}
          actions={actions}
          onClose={close}
        />
      )}
      {/* Dialog chrome and `#root` inert ownership live inside each step's
          visible branch. A step still deciding (private facts loading)
          renders null, so nothing paints or blocks while it decides. */}
      {onboardingStep !== undefined && renderSlot('settings.onboarding', {
        stepId: onboardingStep.id,
        explicit: requestedOnboarding !== undefined,
        complete: () => { completeOnboardingStep(onboardingStep.id) },
        openSection,
      }, { only: onboardingStep.id })}
    </>
  )
}
