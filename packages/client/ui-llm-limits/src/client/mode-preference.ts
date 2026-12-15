/** Ordered resume-mode writes and the failure they leave visible. */
import { createSnapshotStore } from '@anotherharness/ah-client-store'
import type { ConfigForm } from '@anotherharness/ah-client-ui-settings/client'
import type { LimitResumeMode, LimitResumeSettings } from '@anotherharness/ah-llm-limit-resume/client'

/** The `llm-limit-resume` fields the browser reads: the ones the shared eligibility rule needs. */
export type LimitResumeConfig = LimitResumeSettings

/** Mutation state of the mode control. */
export interface ModeMutation {
  /** A write is in flight; the control refuses another. */
  busy: boolean
  /** The latest write was refused or failed; the accepted mode stays shown. */
  failed: boolean
}

/** Writes the Host mode without publishing an optimistic value. */
export class ModePreference {
  /** Observable mutation outcome. */
  readonly state = createSnapshotStore<ModeMutation>({ busy: false, failed: false })

  /** @param form - the Host-owned `llm-limit-resume` configuration form. */
  constructor(private readonly form: ConfigForm<LimitResumeConfig>) {}

  /**
   * Persist the mode; a refusal or a transport failure leaves the accepted mode visible.
   * @param mode - requested mode.
   * @returns completion after the write settles.
   */
  async setMode(mode: LimitResumeMode): Promise<void> {
    if (this.state.getSnapshot().busy) return
    this.state.update((state) => { state.busy = true; state.failed = false })
    let accepted = false
    try {
      accepted = await this.form.set('mode', mode)
    } catch (_error) {
      // The control reports the failed write while the form retains the accepted mode.
    }
    this.state.update((state) => { state.busy = false; state.failed = !accepted })
  }
}
