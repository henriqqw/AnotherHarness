/** Wording shared by the Skills section's tabs and dialogs. */
import type {
  InstalledSkillOrigin, SkillBundleReason, SkillRefreshError, SkillSourceConfig, SkillSourceRejection, SkillSourceUnavailable,
} from '@squidharness/squid-api-remotes/client'
import { fileSizeText, type OverflowMenuConfirm } from '@squidharness/squid-client-ui-primitives'
import type { SkillsLocaleKey } from './locales.ts'
import type { SkillsFailure } from './skills-store.ts'

/** The section's translate function. */
export type SkillsTranslate = (key: SkillsLocaleKey, params?: Record<string, unknown>) => string

/**
 * Word a refused call. The catalog's codes carry the details the Remote contract declares for them;
 * any other failure reads as the Host wrote it.
 * @param failure - the refusal.
 * @param t - section translate function.
 * @returns one sentence for the user.
 */
export function failureText(failure: SkillsFailure, t: SkillsTranslate): string {
  switch (failure.code) {
    case 'skill-catalog/invalid-source':
      return t(`source.${(failure.details as { reason: SkillSourceRejection }).reason}`)
    case 'skill-catalog/invalid-bundle':
      return (failure.details as { reasons: SkillBundleReason[] }).reasons.map(reason => t(`bundle.${reason}`)).join(', ')
    case 'skill-catalog/name-taken': {
      const details = failure.details as { name: string; sourceId: string }
      return t('error.name-taken', { name: details.name, source: details.sourceId })
    }
    case 'skill-catalog/changed-since-review':
      return t('error.changed-since-review')
    default:
      return refreshErrorText(failure, t)
  }
}

/**
 * Word the error a failed refresh left on its source, which carries no details.
 * @param error - the recorded error.
 * @param t - section translate function.
 * @returns one sentence for the user.
 */
export function refreshErrorText(error: Pick<SkillRefreshError, 'code' | 'message'>, t: SkillsTranslate): string {
  switch (error.code) {
    case 'skill-catalog/git-unavailable':
      return t('error.git-unavailable')
    case 'skill-catalog/git-timeout':
      return t('error.git-timeout')
    case 'skill-catalog/git-failed':
      return t('error.git-failed', { message: error.message })
    case 'skill-catalog/invalid-source':
      return t('error.source-unavailable')
    default:
      return error.message
  }
}

/**
 * Word why a source lists nothing.
 * @param unavailable - the source's unavailable state.
 * @param t - section translate function.
 * @returns one sentence for the user.
 */
export function unavailableText(unavailable: SkillSourceUnavailable, t: SkillsTranslate): string {
  return t(unavailable.code === 'skill-catalog/refresh-required' ? 'error.refresh-required' : 'error.source-unavailable')
}

/**
 * Where a source points.
 * @param source - source entry or an installed skill's origin.
 * @returns the URL with its ref, or the folder path.
 */
export function sourceLocation(source: SkillSourceConfig | InstalledSkillOrigin): string {
  if (source.kind === 'local') return source.path
  return source.ref === undefined ? source.url : `${source.url} · ${source.ref}`
}

/**
 * A bundle's size line.
 * @param files - file count.
 * @param bytes - total bytes.
 * @param t - section translate function.
 * @returns the count and the size.
 */
export function sizeText(files: number, bytes: number, t: SkillsTranslate): string {
  const size = fileSizeText(bytes)
  return files === 1 ? t('oneFile', { size }) : t('files', { count: files, size })
}

/**
 * A recorded instant in the reader's locale.
 * @param iso - ISO-8601 instant.
 * @returns the local date and time.
 */
export function timeText(iso: string): string {
  return new Date(iso).toLocaleString()
}

/**
 * The confirm step of a ⋯ menu removal.
 * @param title - dialog title naming what goes.
 * @param description - what the removal deletes and keeps.
 * @param confirmLabel - the confirming action's label.
 * @param t - section translate function.
 * @returns the confirm copy with Cancel and Close.
 */
export function removalConfirm(title: string, description: string, confirmLabel: string, t: SkillsTranslate): OverflowMenuConfirm {
  return { title, description, confirmLabel, cancelLabel: t('cancel'), closeLabel: t('close') }
}
