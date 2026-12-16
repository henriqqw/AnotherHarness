/** General Settings row for work-details presentation. */

import type { SnapshotStore } from '@squidharness/squid-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import { TRANSCRIPT_VIEW_MODES, type TranscriptViewMode } from '../../chat-settings.ts'
import type { ChatKey } from '../locale.ts'
import { COLLAPSE_TIMINGS, DEFAULT_COLLAPSE_TIMING, type CollapseTiming } from '../presentation-policy.ts'
import { chatReset, PreferenceRow } from './PreferenceRow.tsx'

/** Registration-side work-details preference face. */
export interface TranscriptViewRowInjected {
  hooks: {
    /** Persisted work-details preference bound as useTranscriptView. */
    transcriptView: SnapshotStore<TranscriptViewMode>
    /** Browser-local timing bound as useCollapseTiming. */
    collapseTiming: SnapshotStore<CollapseTiming>
  }
  /** Work-details mode used without an explicit saved choice, which Reset restores. */
  transcriptDefault: TranscriptViewMode
  /** Change the work-details presentation. */
  setTranscriptView: (mode: TranscriptViewMode) => void
  /** Retain collapse timing for this Client lifetime without changing Host settings. */
  setCollapseTiming: (timing: CollapseTiming) => void
}

/** Full Settings-row props. */
export type TranscriptViewRowProps =
  PropsRuntime<'settings.general.item'>
  & PropsLocale<'chat'>
  & InjectFace<TranscriptViewRowInjected>

const LABELS = {
  compact: 'settings.transcript.compact',
  standard: 'settings.transcript.standard',
  detailed: 'settings.transcript.detailed',
  verbose: 'settings.transcript.verbose',
} as const satisfies Record<TranscriptViewMode, ChatKey>

const COLLAPSE_LABELS = {
  completion: 'settings.collapse.completion',
  'next-input': 'settings.collapse.nextInput',
} as const satisfies Record<CollapseTiming, ChatKey>

/**
 * Render work-details and browser-local collapse-timing selectors. A
 * work-details change or Reset writes at once and confirms with the shell's
 * Saved toast; collapse timing is not persisted, so it shows none.
 * @param props - composed Settings slot props.
 * @returns the preference row.
 */
export function TranscriptViewRow({
  useTranscriptView, setTranscriptView, transcriptDefault, useCollapseTiming, setCollapseTiming, saved, t,
}: TranscriptViewRowProps) {
  const mode = useTranscriptView(value => value)
  const timing = useCollapseTiming(value => value)
  const title = t('settings.transcript.title')
  const collapseTitle = t('settings.collapse.title')
  return (
    <>
      <PreferenceRow
        title={title}
        description={t('settings.transcript.description')}
        value={mode}
        selectedLabel={t(LABELS[mode])}
        options={TRANSCRIPT_VIEW_MODES.map(id => ({ id, label: t(LABELS[id]) }))}
        reset={chatReset(t, title, transcriptDefault)}
        onSelect={(value) => {
          setTranscriptView(value as TranscriptViewMode)
          saved?.()
        }}
      />
      <PreferenceRow
        title={collapseTitle}
        description={t('settings.collapse.description')}
        value={timing}
        selectedLabel={t(COLLAPSE_LABELS[timing])}
        options={COLLAPSE_TIMINGS.map(id => ({ id, label: t(COLLAPSE_LABELS[id]) }))}
        reset={chatReset(t, collapseTitle, DEFAULT_COLLAPSE_TIMING)}
        onSelect={(value) => { setCollapseTiming(value as CollapseTiming) }}
      />
    </>
  )
}
