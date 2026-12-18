/**
 * A generated commit message (specs/workspace/0007 AC-7, AC-8): names the
 * model it would come from, streams the message into the commit box's draft
 * when the user asks, stops on demand, and never commits. The user's draft is
 * replaced only once the first piece of the message arrives, so a request
 * that fails or is stopped before any text keeps what they had written.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ScmMessageModel } from '@squidharness/squid-api-source-control/types'
import type { SessionId } from '@squidharness/squid-session/types'
import type { SourceControlInjected } from './remote.ts'
import type { SharedValue } from './view-state.ts'

/** A generated commit message's state, as the commit box draws it. */
export interface MessageGeneration {
  /** The model that would answer; undefined until it is known. */
  readonly model: ScmMessageModel | undefined
  readonly running: boolean
  /** Whether the last request carried only part of the staged diff. */
  readonly truncated: boolean
  /** Why the last request failed; undefined when it did not. */
  readonly failure: string | undefined
  readonly generate: () => void
  readonly stop: () => void
}

/** What a generated message needs. */
export interface MessageGenerationOptions extends Pick<SourceControlInjected, 'messageModel' | 'generateMessage'> {
  readonly sessionId: SessionId
  /** The commit box's draft, which the message is streamed into. */
  readonly draft: SharedValue<string>
  /** Changes whenever the repository does, so the model is asked again after a Session's first request. */
  readonly revision: unknown
}

/**
 * Drive a generated commit message.
 * @param options - the calls, the Session, the draft and a revision.
 * @returns the state and the generate and stop actions.
 */
export function useMessageGeneration(options: MessageGenerationOptions): MessageGeneration {
  const { messageModel, generateMessage, sessionId, draft, revision } = options
  const [model, setModel] = useState<ScmMessageModel | undefined>()
  const [running, setRunning] = useState(false)
  const [truncated, setTruncated] = useState(false)
  const [failure, setFailure] = useState<string | undefined>()
  const current = useRef<AbortController | undefined>(undefined)
  useEffect(() => {
    const lifetime = new AbortController()
    void messageModel(sessionId).then((next) => { if (!lifetime.signal.aborted) setModel(next) })
    return () => { lifetime.abort() }
  }, [messageModel, sessionId, revision])
  // Leaving the view stops a request still running.
  useEffect(() => () => { current.current?.abort() }, [])
  const generate = useCallback(() => {
    if (current.current !== undefined) return
    const run = new AbortController()
    current.current = run
    setRunning(true)
    setFailure(undefined)
    setTruncated(false)
    let text = ''
    void (async () => {
      for await (const chunk of generateMessage(sessionId, run.signal)) {
        if (run.signal.aborted) return
        if (chunk.kind === 'start') setTruncated(chunk.truncated)
        if (chunk.kind === 'failed') setFailure(chunk.message)
        if (chunk.kind !== 'text') continue
        text += chunk.text
        draft.set(text.trimStart())
      }
      if (text.trim() !== '') draft.set(text.trim())
    })().catch((error: unknown) => {
      if (!run.signal.aborted) setFailure(error instanceof Error ? error.message : String(error))
    }).finally(() => {
      if (current.current !== run) return
      current.current = undefined
      setRunning(false)
    })
  }, [generateMessage, sessionId, draft])
  const stop = useCallback(() => {
    const run = current.current
    if (run === undefined) return
    current.current = undefined
    run.abort()
    setRunning(false)
  }, [])
  return { model, running, truncated, failure, generate, stop }
}
