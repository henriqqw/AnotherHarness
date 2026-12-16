/** Explicit exceptions and Host packages for the published dependency policy. */

/** Packages treated as Client/Host packages without declaring `squid.client`. */
const CLIENT_FACE_INCLUDE: readonly string[] = []

/** Packages exempted from automatic Client/Host treatment despite declaring `squid.client`. */
const CLIENT_FACE_EXCLUDE: readonly string[] = [
  '@squidharness/squid-api-session-controller',
  '@squidharness/squid-api-workspace-controller',
]

/** Host-only packages whose peer relays are deliberately flattened. */
const HOST_DEPENDENCY_PACKAGES: readonly string[] = [
  '@squidharness/squid-llm',
  '@squidharness/squid-session',
]

/** Required Cordis services whose Host imports are type-only. */
const REQUIRED_SERVICE_PEERS = {
  '@squidharness/squid-api-terminal-controller': ['@squidharness/squid-subprocess'],
} as const satisfies Readonly<Record<string, readonly string[]>>

/** Development-only package relationships not represented by source imports. */
const CONFIGURATION_ONLY_DEV_DEPENDENCIES = {
  '@squidharness/squid-client-locale': ['@squidharness/squid-api-remotes'],
  '@squidharness/squid-client-ui-conversation': [
    '@squidharness/squid-api-remotes',
    '@squidharness/squid-client-ui-workspace',
  ],
  '@squidharness/squid-client-ui-model-selection': ['@squidharness/squid-client-ui-input-trigger'],
  '@squidharness/squid-client-ui-sidebar': ['@squidharness/squid-client-ui-workspace'],
  '@squidharness/squid-client-ui-subagent': ['@squidharness/squid-client-ui-input-trigger'],
  '@squidharness/squid-client-ui-theme': ['@squidharness/squid-api-remotes'],
  '@squidharness/squid-client-ui-tool': ['@squidharness/squid-api-remotes'],
} as const satisfies Readonly<Record<string, readonly string[]>>

/** Workspace packages whose complete runtime surface is safe across duplicate installations. */
const DUPLICATE_SAFE_PACKAGES: readonly string[] = [
  '@squidharness/squid-brand',
  '@squidharness/squid-lazy-require',
  '@squidharness/squid-typert-protocol',
  '@squidharness/squid-util-code-language',
  '@squidharness/squid-util-crypto',
  '@squidharness/squid-util-values',
]

/**
 * Runtime exports whose values remain valid when npm installs another package copy.
 * New entries are forbidden by default. Automated agents must not add an
 * exception; every addition requires explicit human review and a dedicated,
 * prominent heading in the pull request description.
 */
const SAFE_HOST_DEPENDENCY_EXPORTS = {
  '@squidharness/squid-credentials': ['credentialKey'],
  '@squidharness/squid-deque': ['Deque'],
  '@squidharness/squid-llm': ['callConfigEquals'],
  '@squidharness/squid-session-format': ['sessionFormatLogFilename'],
  '@squidharness/squid-timeout': ['MAX_TIMER_DELAY_MS'],
  '@squidharness/schemastery': ['default'],
} as const satisfies HostDependencyExports

/** Runtime exports that require every consumer to resolve the provider's shared peer instance. */
const PEER_REQUIRED_HOST_EXPORTS = {
  '@squidharness/squid-client-connection': ['OperatorPeer'],
  '@squidharness/squid-scope': ['carrierKeyOf', 'createScope', 'scopeOf', 'scopeTarget'],
  '@squidharness/squid-session': ['SESSION_FORMAT_VERSION'],
  '@squidharness/squid-session-persistence': ['SessionPersistenceNotFoundError'],
} as const satisfies HostDependencyExports

/** Exact import specifier to reviewed runtime exports. */
type HostDependencyExports = Readonly<Record<string, readonly string[]>>

/** Complete configurable input to package dependency classification. */
export interface PackageDependencyPolicy {
  readonly clientFaceInclude: readonly string[]
  readonly clientFaceExclude: readonly string[]
  readonly hostPackages: readonly string[]
  readonly requiredServicePeers?: Readonly<Record<string, readonly string[]>>
  readonly configurationOnlyDevDependencies: Readonly<Record<string, readonly string[]>>
  readonly duplicateSafePackages?: readonly string[]
  readonly safeHostDependencyExports: HostDependencyExports
  readonly peerRequiredHostExports: HostDependencyExports
}

/** Repository dependency policy consumed by verification and benchmarking. */
export const PACKAGE_DEPENDENCY_POLICY: PackageDependencyPolicy = {
  clientFaceInclude: CLIENT_FACE_INCLUDE,
  clientFaceExclude: CLIENT_FACE_EXCLUDE,
  hostPackages: HOST_DEPENDENCY_PACKAGES,
  requiredServicePeers: REQUIRED_SERVICE_PEERS,
  configurationOnlyDevDependencies: CONFIGURATION_ONLY_DEV_DEPENDENCIES,
  duplicateSafePackages: DUPLICATE_SAFE_PACKAGES,
  safeHostDependencyExports: SAFE_HOST_DEPENDENCY_EXPORTS,
  peerRequiredHostExports: PEER_REQUIRED_HOST_EXPORTS,
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Whether a package manifest declares a dynamically loaded Client entry. */
export function hasClientDeclaration(squidField: unknown): boolean {
  return isRecord(squidField) && Object.hasOwn(squidField, 'client')
}

/** Whether the repository policy flattens one package's non-Cordis peers. */
export function usesFlattenedPackageDependencies(
  manifestPath: string,
  packageName: string,
  squidField: unknown,
  policy: PackageDependencyPolicy = PACKAGE_DEPENDENCY_POLICY,
): boolean {
  if (!manifestPath.startsWith('packages/') || manifestPath.startsWith('packages/experimental/')) return false
  if (policy.hostPackages.includes(packageName)) return true
  if (manifestPath.startsWith('packages/client/')) return true
  const included = hasClientDeclaration(squidField) || policy.clientFaceInclude.includes(packageName)
  return included && !policy.clientFaceExclude.includes(packageName)
}
