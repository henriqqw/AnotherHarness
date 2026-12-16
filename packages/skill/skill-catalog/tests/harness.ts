/** Skill catalog tests mount real domain storage, the local subprocess runtime, the skill registry, and real Git repositories. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { onTestFinished } from 'vitest'
import { Context } from '@squidharness/cordis'
import SkillRegistry, { type SkillProvider } from '@squidharness/squid-skill'
import { remoteErrorOf } from '@squidharness/squid-typert-protocol'
import Storage from '@squidharness/squid-storage'
import { DomainFacility, defineDomain, domainTable } from '@squidharness/squid-storage-domain'
import { z } from 'zod'
import LocalSubprocessRuntime from '@squidharness/squid-subprocess-local'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import SkillCatalog, { type SkillCatalogService, type SkillSourceId } from '../src/index.ts'

export { MemoryMediaPool }

/**
 * Case budget for a suite whose cases build and clone real Git repositories, so process creation
 * bounds them rather than their assertions. It matches SQUID_COVERAGE_TEST_TIMEOUT_MS, which the
 * coverage lanes pass as --testTimeout: a describe value overrides that flag rather than yielding
 * to it, so a smaller one would lower what the lane grants. The harness teardown hooks take the
 * same budget, because disposing the subprocess runtime and deleting the scratch trees pay the same
 * contention and Vitest's hook default is 10 s.
 */
export const GIT_SUITE_TIMEOUT_MS = 90_000

/** A fresh real directory removed after the test. */
export function scratch(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  onTestFinished(() => { rmSync(dir, { recursive: true, force: true }) }, GIT_SUITE_TIMEOUT_MS)
  return dir
}

/** Write files under a directory, creating parents. */
export function writeTree(dir: string, files: Readonly<Record<string, string | Buffer>>): void {
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, ...path.split('/'))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content)
  }
}

/** SKILL.md text with the given frontmatter fields and body. */
export function skillText(name: string, description = `${name} description.`, body = `Use ${name}.`): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`
}

/** Run Git with a fixed identity and no line-ending conversion. */
export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', [
    '-c', 'user.name=Catalog Test', '-c', 'user.email=catalog@example.invalid', '-c', 'core.autocrlf=false',
    '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args,
  ], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

/** Create a repository holding the files, committed on `main`. */
export function gitRepo(files: Readonly<Record<string, string | Buffer>>): { dir: string; url: string } {
  const dir = scratch('squid-skill-catalog-repo-')
  git(dir, 'init', '-q')
  writeTree(dir, files)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'skills')
  return { dir, url: pathToFileURL(dir).href }
}

/** Commit the current tree of a repository. */
export function commitAll(dir: string, message = 'update'): void {
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', message)
}

/** Read a file as text. */
export function read(path: string): string {
  return readFileSync(path, 'utf8')
}

/** Options of {@link catalogHarness}. */
export interface HarnessOptions {
  /** Row configuration merged over the test defaults (`allowedGitProtocols: ['file']`). */
  readonly config?: Record<string, unknown>
  /** Storage shared with an earlier harness, for restarts. */
  readonly pool?: MemoryMediaPool
  /** Managed root shared with an earlier harness, for restarts. */
  readonly root?: string
  /** Runs before the catalog row mounts. */
  readonly before?: (ctx: Context) => void | Promise<void>
}

/** A mounted catalog. */
export interface CatalogHarness {
  readonly ctx: Context
  readonly catalog: SkillCatalogService
  readonly root: string
  readonly pool: MemoryMediaPool
  /** Dispose the Context; later calls are no-ops. */
  readonly stop: () => Promise<void>
}

/**
 * Mount the catalog with real storage, the local subprocess runtime, and the skill registry.
 * @param options - row configuration and restart state.
 * @returns the mounted catalog.
 */
export async function catalogHarness(options: HarnessOptions = {}): Promise<CatalogHarness> {
  const root = options.root ?? join(scratch('squid-skill-catalog-root-'), 'catalog')
  const pool = options.pool ?? new MemoryMediaPool()
  const ctx = new Context()
  let stopped = false
  const stop = async (): Promise<void> => {
    if (stopped) return
    stopped = true
    await ctx.fiber.dispose()
  }
  onTestFinished(stop, GIT_SUITE_TIMEOUT_MS)
  await ctx.plugin(Storage)
  const backend = new MemoryStorageBackend(pool)
  ctx.effect(() => ctx.storage.backend.register('fixture', backend))
  const facility = new DomainFacility(ctx, { backend: 'fixture' })
  ctx.effect(() => {
    const unmount = ctx.storage.mount('domain', facility)
    ctx.provide('storageDomain', facility)
    return async () => { await facility.closeAll(); unmount() }
  })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(SkillRegistry)
  await options.before?.(ctx)
  await ctx.plugin(SkillCatalog, { root, allowedGitProtocols: ['file'], ...options.config } as never)
  return { ctx, catalog: ctx.get('skillCatalog')!, root, pool, stop }
}

/** Brand a literal source id. */
export function sourceId(value: string): SkillSourceId {
  return value as SkillSourceId
}

/**
 * Await a promise that must reject with a RemoteError.
 * @param promise - the call.
 * @returns the error's code and details.
 */
export async function failure(promise: Promise<unknown>): Promise<{ code: string; details: unknown }> {
  const error = await promise.then(() => undefined, (reason: unknown) => reason)
  const remote = remoteErrorOf(error)
  if (remote === undefined) throw new Error(`expected a RemoteError, got ${String(error)}`)
  return { code: remote.code, details: remote.details }
}

/**
 * Record the providers registered after this call, for direct `get` calls.
 * @param ctx - context owning the skill registry.
 * @returns the registered providers, in order.
 */
export function captureProviders(ctx: Context): SkillProvider[] {
  const providers: SkillProvider[] = []
  const register = ctx.skills.registerProvider.bind(ctx.skills)
  ctx.skills.registerProvider = create => register((control) => {
    const provider = create(control)
    providers.push(provider)
    return provider
  })
  return providers
}

/**
 * Install one bundle from a refreshed source.
 * @param catalog - the service.
 * @param id - source id.
 * @param name - bundle name.
 * @returns the installed view.
 */
export async function installFrom(catalog: SkillCatalogService, id: string, name: string) {
  const review = await catalog.preview({ sourceId: sourceId(id), name })
  return catalog.installSkill({ sourceId: sourceId(id), name, treeHash: review.treeHash })
}

const rawLedger = defineDomain({
  name: 'skill_catalog', version: 1,
  tables: { installed: domainTable<string, unknown>(z.unknown()), refreshes: domainTable<string, unknown>(z.unknown()) },
})

/**
 * Write ledger records as stored values, bypassing the catalog's schema.
 * @param pool - storage shared with the catalog mounted next.
 * @param installed - `installed` table records by key.
 */
export async function seedLedger(pool: MemoryMediaPool, installed: Readonly<Record<string, unknown>>): Promise<void> {
  const ctx = new Context()
  await ctx.plugin(Storage)
  const backend = new MemoryStorageBackend(pool)
  ctx.effect(() => ctx.storage.backend.register('fixture', backend))
  const facility = new DomainFacility(ctx, { backend: 'fixture' })
  const domain = await facility.open(rawLedger)
  for (const [key, value] of Object.entries(installed)) await domain.table('installed').put(key, value)
  await domain.close()
  await ctx.fiber.dispose()
}
