/**
 * The composer's "Send to several models…" control (spec session/0004): a
 * square glyph button that opens a picker of configured models. The picker
 * states how many runs the send starts before the user confirms it.
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Checkbox, Modal, Tooltip } from '@squidharness/squid-client-ui-primitives'
import type { ObservableSnapshot } from '@squidharness/squid-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { SessionId } from '@squidharness/squid-session/types'
import { canFanOut, FAN_OUT_MAX_MODELS, FAN_OUT_MIN_MODELS, type FanOutChoice, type FanOutGroup } from './fan-out.ts'
import css from './FanOut.module.css'

/** The configured models the picker lists, by provider. */
export interface FanOutCatalogState {
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly groups: readonly {
    readonly id: string
    readonly name: string
    readonly choices: readonly FanOutChoice[]
  }[]
}

/** The catalog read and the send the sub-plugin supplies. */
export interface FanOutButtonInjected {
  hooks: {
    fanOutCatalog: ObservableSnapshot<FanOutCatalogState>
  }
  /** Load the Host model catalog once it is needed. */
  loadModelCatalog: () => void
  /**
   * Send one prompt to every chosen model, each in its own Session.
   * @param sourceId - the Session whose composer sends.
   * @param prompt - the draft text.
   * @param choices - two to four models.
   * @returns the group with every member's Session or failure.
   */
  sendFanOut: (sourceId: SessionId, prompt: string, choices: readonly FanOutChoice[]) => Promise<FanOutGroup>
}

/** The entry's composed props. */
export type FanOutButtonProps = PropsRuntime<'conversation.input.right'> & InjectFace<FanOutButtonInjected> & PropsLocale<'conversation'>

function keyOf(choice: FanOutChoice): string {
  return JSON.stringify([choice.model.provider, choice.model.model])
}

const PREVIEW_CHARS = 160

/**
 * Render the fan-out control and its picker.
 * @param props - the Session seats, the injected catalog and send, and copy.
 * @returns the control, or nothing for a subagent Session.
 */
export function FanOutButton({
  sessionId, useSession, useInput, inputActions, useFanOutCatalog, loadModelCatalog, sendFanOut, t,
}: FanOutButtonProps): ReactNode {
  const draft = useInput(input => input.draft)
  const plain = useInput(input => input.phase === 'plain' && input.attachmentIds.length === 0)
  const subagent = useSession(session => session.subagent !== null)
  const catalog = useFanOutCatalog(value => value)
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState<readonly FanOutChoice[]>([])
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const prompt = draft.trim()
  useEffect(() => {
    if (open && catalog.status === 'idle') loadModelCatalog()
  }, [open, catalog.status, loadModelCatalog])
  if (subagent) return null
  const available = prompt !== '' && plain && !prompt.startsWith('/')
  const toggle = (choice: FanOutChoice, on: boolean): void => {
    setChosen(current => on
      ? [...current.filter(entry => keyOf(entry) !== keyOf(choice)), choice]
      : current.filter(entry => keyOf(entry) !== keyOf(choice)))
  }
  const close = (): void => {
    if (sending) return
    setOpen(false)
    setFailed(null)
  }
  const send = (): void => {
    if (!canFanOut(chosen.length) || sending) return
    setSending(true)
    setFailed(null)
    sendFanOut(sessionId, prompt, chosen).then((group) => {
      if (group.members.every(member => member.sessionId === undefined)) {
        setFailed(t('fanout.allFailed'))
        return
      }
      inputActions.setDraft('')
      setChosen([])
      setOpen(false)
    }, (error: unknown) => {
      setFailed(error instanceof Error ? error.message : String(error))
    }).finally(() => { setSending(false) })
  }
  const chosenKeys = new Set(chosen.map(keyOf))
  const full = chosen.length >= FAN_OUT_MAX_MODELS
  const preview = Array.from(prompt).length > PREVIEW_CHARS ? `${Array.from(prompt).slice(0, PREVIEW_CHARS).join('')}…` : prompt
  return (
    <>
      <Tooltip label={t('fanout.open')} side="top" delayMs={500}>
        <button type="button" className={css.trigger} aria-label={t('fanout.open')} aria-haspopup="dialog"
          disabled={!available} data-fan-out-trigger onClick={() => { setOpen(true) }}>
          <span aria-hidden>{'⇶'}</span>
        </button>
      </Tooltip>
      <Modal open={open} onClose={close} title={t('fanout.title')} closeLabel={t('fanout.close')}
        description={t('fanout.description', { min: String(FAN_OUT_MIN_MODELS), max: String(FAN_OUT_MAX_MODELS) })}
        footer={<div className={css.footer}>
          <span className={css.runs} data-fan-out-runs={chosen.length} role="status">
            {t(chosen.length === 1 ? 'fanout.runs.one' : 'fanout.runs', { count: String(chosen.length) })}
          </span>
          <Button variant="ghost" onClick={close} disabled={sending}>{t('fanout.cancel')}</Button>
          <Button variant="primary" onClick={send} disabled={!canFanOut(chosen.length) || sending}>
            {t('fanout.send', { count: String(chosen.length) })}
          </Button>
        </div>}>
        <div className={css.picker} data-fan-out-picker>
          <blockquote className={css.prompt}>{preview}</blockquote>
          {catalog.status === 'loading' || catalog.status === 'idle'
            ? <p className={css.state} role="status">{t('fanout.loading')}</p>
            : catalog.status === 'error'
              ? <p className={css.state}>{t('fanout.catalogError')}
                <Button size="sm" variant="ghost" onClick={loadModelCatalog}>{t('fanout.retry')}</Button></p>
              : catalog.groups.map(group => (
                <fieldset key={group.id} className={css.group}>
                  <legend className={css.legend}>{group.name}</legend>
                  {group.choices.map((choice) => {
                    const on = chosenKeys.has(keyOf(choice))
                    return <Checkbox key={keyOf(choice)} className={css.choice} checked={on} label={choice.label}
                      disabled={!on && full} onChange={(next) => { toggle(choice, next) }} />
                  })}
                </fieldset>
              ))}
          {failed !== null && <p className={css.error} role="alert">{failed}</p>}
        </div>
      </Modal>
    </>
  )
}
