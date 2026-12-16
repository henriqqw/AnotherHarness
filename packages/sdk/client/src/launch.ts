/**
 * Resolve the public SDK launch configuration to one squid subprocess.
 * @module @squidharness/squid-sdk-client/launch
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { HarnessClientOptions } from './types.ts'

/** Default bound for a profile to answer the SDK initialize handshake. */
export const DEFAULT_INITIALIZE_TIMEOUT_MS = 10_000

/** Internal generic process launch used by the transport and fake-runtime tests. */
export interface RuntimeProcessOptions {
  command: string
  args: string[]
  cwd?: string
  /** Materialize the complete child environment when the client starts its subprocess. */
  environment: () => NodeJS.ProcessEnv
  description: string
  initializeTimeoutMs: number
  requestTimeoutMs?: number
  shutdownTimeoutMs?: number
  disposeEofGraceMs?: number
  disposeGraceMs?: number
}

/** Node argv plus internal profile patches required by one resolved squid entry. */
export interface SquidNodeLaunch {
  /** Arguments before the profile selector. */
  nodeArgs: string[]
  /** Internal patches applied below caller-supplied patches. */
  patches: string[]
  /** Environment values required by the resolved entry mode. */
  environment: NodeJS.ProcessEnv
}

interface PackageManifest {
  version?: unknown
  bin?: unknown
}

/** Read a package manifest from one resolved package.json URL. */
function manifest(url: string): PackageManifest {
  return JSON.parse(readFileSync(fileURLToPath(url), 'utf8')) as PackageManifest
}

/**
 * Resolve and version-check a squid executable from package manifests.
 * @param squidManifestUrl - resolved URL of the squid package manifest.
 * @param clientManifestUrl - resolved URL of the SDK client manifest.
 * @returns the absolute squid executable path.
 */
export function resolveSquidBinFromManifests(squidManifestUrl: string, clientManifestUrl: string): string {
  const squidManifest = manifest(squidManifestUrl)
  const clientManifest = manifest(clientManifestUrl)
  if (typeof squidManifest.version !== 'string' || squidManifest.version !== clientManifest.version) {
    throw new Error(`squid SDK client ${String(clientManifest.version)} requires the same squid version, got ${String(squidManifest.version)}`)
  }
  const bin = typeof squidManifest.bin === 'object' && squidManifest.bin !== null
    ? (squidManifest.bin as Record<string, unknown>).squid
    : squidManifest.bin
  if (typeof bin !== 'string' || bin === '') throw new Error('@squidharness/squid declares no squid executable')
  return resolve(dirname(fileURLToPath(squidManifestUrl)), bin)
}

/**
 * Resolve and version-check the built squid executable installed with this SDK.
 * @returns the absolute built executable path, whether or not it exists in a source checkout.
 */
export function installedSquidBin(): string {
  return resolveSquidBinFromManifests(
    import.meta.resolve('@squidharness/squid/package.json'),
    new URL('../package.json', import.meta.url).href,
  )
}

/**
 * Resolve the Node launch for one same-version squid package.
 * @param squidManifestUrl - resolved URL of the squid package manifest.
 * @param clientManifestUrl - resolved URL of the SDK client manifest.
 * @param sourceLoaderUrl - optional absolute tsx loader URL for deterministic tests.
 * @returns built output, or the source entry plus its compatibility patch and tsx environment.
 */
export function resolveSquidNodeLaunchFromManifests(
  squidManifestUrl: string,
  clientManifestUrl: string,
  sourceLoaderUrl?: string,
): SquidNodeLaunch {
  const bin = resolveSquidBinFromManifests(squidManifestUrl, clientManifestUrl)
  if (existsSync(bin)) return { nodeArgs: [bin], patches: [], environment: {} }

  const packageDir = dirname(fileURLToPath(squidManifestUrl))
  const sourceBin = resolve(packageDir, 'src/bin.ts')
  const sourcePatch = resolve(packageDir, 'src/sdk-source.cordis.patch.yml')
  const sourceTsconfig = resolve(packageDir, 'tsconfig.json')
  if (!existsSync(sourceBin) || !existsSync(sourcePatch) || !existsSync(sourceTsconfig)) {
    throw new Error(
      `@squidharness/squid is missing its built executable ${bin} and complete source launch files ${sourceBin}, ${sourcePatch}, ${sourceTsconfig}`,
    )
  }
  const loader = sourceLoaderUrl ?? import.meta.resolve('tsx/esm')
  return {
    nodeArgs: ['--import', loader, sourceBin],
    patches: [sourcePatch],
    environment: { TSX_TSCONFIG_PATH: sourceTsconfig },
  }
}

/**
 * Resolve the installed squid package to a built or source Node launch.
 * @returns the launch descriptor for the current checkout or installed package.
 */
function installedSquidNodeLaunch(): SquidNodeLaunch {
  return resolveSquidNodeLaunchFromManifests(
    import.meta.resolve('@squidharness/squid/package.json'),
    new URL('../package.json', import.meta.url).href,
  )
}

/**
 * Resolve caller-relative filesystem inputs and construct canonical squid argv.
 * @param options - public SDK launch options.
 * @param callerCwd - parent-process directory used for lexical resolution.
 * @returns one generic subprocess spec for the JSON-RPC transport.
 */
export function resolveSquidLaunch(
  options: HarnessClientOptions = {},
  callerCwd: string = process.cwd(),
): RuntimeProcessOptions {
  const profile = options.profile ?? 'sdk'
  const squidLaunch = options.squidBin === undefined
    ? installedSquidNodeLaunch()
    : { nodeArgs: [resolve(callerCwd, options.squidBin)], patches: [], environment: {} }
  const patches = [
    ...squidLaunch.patches,
    ...(options.patches ?? []).map(path => resolve(callerCwd, path)),
  ]
  const squidHome = options.squidHome === undefined ? undefined : resolve(callerCwd, options.squidHome)
  return {
    command: process.execPath,
    args: [...squidLaunch.nodeArgs, '--profile', profile, ...patches.flatMap(path => ['--patch', path])],
    ...options.processCwd === undefined ? {} : { cwd: resolve(callerCwd, options.processCwd) },
    environment: () => ({
      ...(options.env ?? process.env),
      ...squidLaunch.environment,
      ...squidHome === undefined ? {} : { SQUID_HOME: squidHome },
    }),
    description: `squid profile ${JSON.stringify(profile)}`,
    initializeTimeoutMs: options.initializeTimeoutMs ?? DEFAULT_INITIALIZE_TIMEOUT_MS,
    ...options.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: options.requestTimeoutMs },
    ...options.shutdownTimeoutMs === undefined ? {} : { shutdownTimeoutMs: options.shutdownTimeoutMs },
    ...options.disposeEofGraceMs === undefined ? {} : { disposeEofGraceMs: options.disposeEofGraceMs },
    ...options.disposeGraceMs === undefined ? {} : { disposeGraceMs: options.disposeGraceMs },
  }
}
