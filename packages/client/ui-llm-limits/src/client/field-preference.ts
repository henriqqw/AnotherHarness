/** Ordered writes of one Host configuration field and the failure they leave visible. */
import { createSnapshotStore } from '@squidharness/squid-client-store'
import type { ConfigForm } from '@squidharness/squid-client-ui-settings/client'

/** Mutation state of a control that writes one field. */
export interface FieldMutation {
  /** A write is in flight; the control refuses another. */
  busy: boolean
  /** The latest write was refused or failed; the accepted value stays shown. */
  failed: boolean
}

/** Writes Host fields without publishing an optimistic value. */
export class FieldPreference<Config> {
  /** Observable mutation outcome. */
  readonly state = createSnapshotStore<FieldMutation>({ busy: false, failed: false })

  /** @param form - the Host-owned configuration form. */
  constructor(protected readonly form: ConfigForm<Config>) {}

  /**
   * Persist one field; a refusal or a transport failure leaves the accepted value visible.
   * @param field - field inside the namespace section.
   * @param value - the requested value.
   * @returns whether the Host accepted the write, after it settles; false when another write was in flight.
   */
  protected async write(field: keyof Config & string, value: unknown): Promise<boolean> {
    if (this.state.getSnapshot().busy) return false
    this.state.update((state) => { state.busy = true; state.failed = false })
    let accepted = false
    try {
      accepted = await this.form.set(field, value)
    } catch (_error) {
      // The control reports the failed write while the form retains the accepted value.
    }
    this.state.update((state) => { state.busy = false; state.failed = !accepted })
    return accepted
  }
}
