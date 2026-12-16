/** Ordered resume-mode writes and the failure they leave visible. */
import type { LimitResumeMode, LimitResumeSettings } from '@squidharness/squid-llm-limit-resume/client'
import { FieldPreference, type FieldMutation } from './field-preference.ts'

/** The `llm-limit-resume` fields the browser reads: the ones the shared eligibility rule needs. */
export type LimitResumeConfig = LimitResumeSettings

/** Mutation state of the mode control. */
export type ModeMutation = FieldMutation

/** Writes the Host mode without publishing an optimistic value. */
export class ModePreference extends FieldPreference<LimitResumeConfig> {
  /**
   * Persist the mode; a refusal or a transport failure leaves the accepted mode visible.
   * @param mode - requested mode.
   * @returns completion after the write settles.
   */
  async setMode(mode: LimitResumeMode): Promise<void> {
    await this.write('mode', mode)
  }
}
