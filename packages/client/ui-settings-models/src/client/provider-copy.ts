/** Provider identity in the Models page's localized copy. */

/** Provider identity shared by card actions and confirmation copy. */
export interface ProviderIdentity {
  /** Stable provider route id. */
  provider: string
  /** Human-facing provider name. */
  displayName: string
}

/**
 * Stable visible and accessible identity for one provider target.
 * @param target - the provider's route and name.
 * @returns the name, followed by the route id when the two differ.
 */
export function providerTargetLabel(target: ProviderIdentity): string {
  return target.provider === target.displayName
    ? target.provider
    : `${target.displayName} (${target.provider})`
}

/**
 * Replace the one provider placeholder in localized copy.
 * @param template - localized text holding `{provider}`.
 * @param target - the provider it names.
 * @returns the text naming the provider.
 */
export function providerCopy(template: string, target: ProviderIdentity): string {
  return template.replace('{provider}', () => providerTargetLabel(target))
}
