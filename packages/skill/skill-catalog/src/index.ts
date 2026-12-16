/**
 * Skill catalog: sources the user adds, reviewed installs into a managed root, the
 * installed-skill ledger, and the `catalog` skill provider in the registry's global layer.
 */
import { randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import z from '@squidharness/schemastery'
import { Context, Service, type Volatile } from '@squidharness/cordis'
import type {} from '@squidharness/cordis-plugin-loader'
import type {} from '@squidharness/squid-settings'
import type {} from '@squidharness/squid-agent-preset-registry'
import type {} from '@squidharness/squid-subprocess'
import type { Domain } from '@squidharness/squid-storage-domain'
import { Remote, RemoteError, remoteErrorOf, TypertRemoteService } from '@squidharness/squid-typert-protocol'
import {
  isSkillName, parseSkillMarkdown, type SkillCandidate, type SkillDefinition, type SkillProviderControl, type SkillSummary,
} from '@squidharness/squid-skill'
import {
  byCodePoint, hashFile, readBundle, scanSource, walkTree, type BundleLimits, type SourceListing, type TreeSpecials,
} from './bundle.ts'
import { GitRunner } from './git.ts'
import { KeyedLock } from './lock.ts'
import {
  GIT_PROTOCOLS, isBundlePath, isSourceId, newSourceId, refusedSources, sourceConfigs, sourceLocation, sourceRejection,
} from './source.ts'
import { skillCatalogDomain, type InstalledSkill, type RefreshRecord } from './storage.ts'
import type {
  GitProtocol, InstalledSkillTarget, InstalledSkillView, SkillBundleState, SkillBundleTarget, SkillEnableRequest,
  SkillFileRequest, SkillFileView, SkillInstallRequest, SkillRemoval, SkillReview, SkillShadow, SkillSourceConfig, SkillSourceEntry,
  SkillSourceId, SkillSourceRejection, SkillSourceRequest, SkillSourceTarget, SkillSourceUnavailable, SkillSourceView,
} from './types.ts'

export type * from './types.ts'
export { skillCatalogDomain } from './storage.ts'
export type { InstalledSkill, RefreshRecord } from './storage.ts'
export { GIT_ENV, hardeningArgs } from './git.ts'
export { gitTransport, isBundlePath, isGitRef, isSourceId, newSourceId, sourceRejection } from './source.ts'
export { treeHashOf } from './bundle.ts'
export { publishDirectory } from './publish.ts'
import { publishDirectory } from './publish.ts'

declare module '@squidharness/cordis' {
  interface Context {
    /** Skill sources, reviewed installs, and the installed-skill ledger. */
    skillCatalog: SkillCatalogService
  }
}

/** Configuration of the `skill-catalog` row. */
export interface Config {
  /** Absolute managed root holding clones, installed copies, staging, and the empty hooks directory. */
  root: string
  /** Sources the user added; written by `addSource` and `removeSource`. */
  sources: Volatile<SkillSourceEntry[]>
  /** Git transports a source URL may use. */
  allowedGitProtocols: GitProtocol[]
  /** Deadline of one Git command, in milliseconds. */
  gitTimeoutMs: number
  /** Bytes of Git output kept for a failure message. */
  gitOutputMaxBytes: number
  /** Total file bytes one bundle may hold. */
  maxSkillBytes: number
  /** Files one bundle may hold. */
  maxFilesPerSkill: number
  /** Directory levels below a source root that discovery visits. */
  scanMaxDepth: number
  /** Registry rank of installed skills; lower ranks win duplicates within the global layer. */
  rank: number
}

/** Provider name of installed skills in the registry. */
export const CATALOG_PROVIDER = 'catalog'

/** Sidecar inside a clone's `.git` recording its link and submodule entries for scans without Git. */
const SPECIALS_FILE = 'squid-skill-catalog.json'

const NO_SPECIALS: TreeSpecials = { links: [], submodules: [] }

const sourceIdSchema = z.string().pattern(/^[a-z0-9][a-z0-9-]{0,63}$/).required()

const sourceSchema = z.union([
  z.object({ id: sourceIdSchema, kind: z.const('git').required(), url: z.string().min(1).required(), ref: z.string().min(1) }),
  z.object({ id: sourceIdSchema, kind: z.const('local').required(), path: z.string().min(1).required() }),
])

/** A source listing with what reading its bundles again needs. */
interface CachedListing {
  readonly listing: SourceListing
  readonly base: string
  readonly specials: TreeSpecials
}

/** Result of comparing a managed copy with its ledger entry. */
interface Verification {
  readonly modified: readonly string[]
  readonly skill?: Buffer
}

/**
 * Host service serving the `skillCatalog` Remote. Only `refresh` of a Git source runs
 * Git; every other operation reads and writes files under `root` and the ledger.
 */
export class SkillCatalogService extends TypertRemoteService {
  static inject = ['storageDomain', 'subprocess', 'skills']

  static Config = z.object({
    root: z.string().required(),
    sources: z.array(sourceSchema).default([]).volatile(),
    allowedGitProtocols: z.array(z.union(GIT_PROTOCOLS)).default(['https', 'ssh']),
    gitTimeoutMs: z.natural().min(1).default(120_000),
    gitOutputMaxBytes: z.natural().min(1).default(65_536),
    maxSkillBytes: z.natural().min(1).default(8_388_608),
    maxFilesPerSkill: z.natural().min(1).default(256),
    scanMaxDepth: z.natural().min(1).default(4),
    rank: z.number().default(450),
  })

  private readonly root: string
  private readonly limits: BundleLimits
  private readonly git: GitRunner
  private readonly lifetime = new AbortController()
  private readonly locks = new KeyedLock()
  private readonly inflight = new Set<Promise<unknown>>()
  private readonly ready: Promise<Domain<typeof skillCatalogDomain>>
  private readonly initialized: PromiseLike<unknown>
  /** Profile entry id that `settings.update` writes; absent without a Loader. */
  private readonly entryId: string | undefined
  /** Entries a live profile edit introduced that this Host refuses. */
  private refused = new Map<string, SkillSourceRejection>()
  private readonly listings = new Map<string, CachedListing | SkillSourceUnavailable>()
  /** Installed skills whose managed copy differs from the ledger, with the affected paths. */
  private readonly modified = new Map<string, readonly string[]>()
  private control: SkillProviderControl | undefined

  /**
   * @param ctx - Host context with storage domains, the subprocess seam, and the skill registry.
   * @param config - validated row configuration.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'skillCatalog')
    if (!isAbsolute(config.root)) throw new Error(`skill-catalog: root must be an absolute path, got "${config.root}"`)
    if (config.allowedGitProtocols.length === 0) throw new Error('skill-catalog: allowedGitProtocols must not be empty')
    if (!Number.isFinite(config.rank)) throw new Error('skill-catalog: rank must be a finite number')
    const sources = sourceConfigs(config.sources.get())
    for (const { index, id, reason } of refusedSources(sources, config.allowedGitProtocols)) {
      throw new Error(`skill-catalog: sources[${index}] (id "${id}") is refused: ${reason}`)
    }
    this.root = config.root
    this.limits = { maxFilesPerSkill: config.maxFilesPerSkill, maxSkillBytes: config.maxSkillBytes }
    this.git = new GitRunner(ctx, {
      hooksPath: join(this.root, 'empty-hooks'), allowedProtocols: config.allowedGitProtocols,
      timeoutMs: config.gitTimeoutMs, outputMaxBytes: config.gitOutputMaxBytes,
    })
    this.entryId = ctx.fiber.entry?.options.id
    ctx.on('loader/volatile-update', () => { this.revalidate() })
    ctx.skills.registerProvider((control) => {
      this.control = control
      return {
        name: CATALOG_PROVIDER,
        list: () => this.candidates(),
        get: candidate => this.load(candidate),
      }
    })
    this.ready = ctx.storageDomain.open(skillCatalogDomain).then(async (domain) => {
      for (const [key, entry] of domain.table('installed').entries()) {
        if (key !== entry.name) {
          await domain.close().catch((error: unknown) => {
            ctx.logger.warn(`skill-catalog: closing the ledger after a key mismatch failed: ${String(error)}`)
          })
          throw new Error(`skill-catalog: ledger key "${key}" differs from skill name "${entry.name}"`)
        }
      }
      return domain
    })
    this.initialized = ctx.effect(async () => {
      const domain = await this.ready
      const cleanup = ctx.effect(() => async () => {
        this.lifetime.abort(new Error('skill-catalog is stopping'))
        await Promise.allSettled([...this.inflight])
        await domain.close()
      })
      await this.prepareRoot()
      for (const [name, entry] of domain.table('installed').entries()) {
        const { modified } = await this.verify(entry)
        if (modified.length > 0) this.modified.set(name, modified)
      }
      return cleanup
    })
  }

  async [Service.init](): Promise<void> {
    await this.initialized
  }

  /**
   * List every source with its refresh record and the listing of its last scan. After a
   * Host start the first call scans existing clones and refreshed local folders without Git.
   * @returns one view per configured source, in Config order.
   */
  @Remote('sources')
  async sources(): Promise<SkillSourceView[]> {
    const views: SkillSourceView[] = []
    for (const { id } of this.currentSources()) {
      views.push(await this.exclusive([`source:${id}`], async domain => this.sourceView(domain, this.sourceOf(id))))
    }
    return views
  }

  /**
   * Validate a source, assign its id, and save it in the profile patch. Never contacts the network.
   * @param request - Git URL with optional ref, or an absolute local folder.
   * @returns the new source, not yet refreshed.
   * @throws RemoteError `skill-catalog/invalid-source` with the reason; nothing is saved.
   */
  @Remote('addSource')
  async addSource(request: SkillSourceRequest): Promise<SkillSourceView> {
    return this.exclusive(['profile'], async (domain) => {
      const sources = this.currentSources()
      let reason = sourceRejection(request, this.config.allowedGitProtocols)
      if (reason === undefined && request.kind === 'local' && !await isDirectory(request.path)) reason = 'path-not-found'
      if (reason === undefined && sources.some(source => sourceLocation(source) === sourceLocation(request))) reason = 'duplicate'
      if (reason !== undefined) throw new RemoteError('skill-catalog/invalid-source', `The source is refused: ${reason}`, { reason })
      const id = newSourceId(request, new Set(sources.map(source => source.id)))
      const source: SkillSourceConfig = request.kind === 'git'
        ? { id, kind: 'git', url: request.url, ...request.ref === undefined ? {} : { ref: request.ref } }
        : { id, kind: 'local', path: request.path }
      await this.writeSources([...sources, source])
      this.emitChanged()
      return this.sourceView(domain, source)
    })
  }

  /**
   * Remove a source from the profile patch with its clone and refresh record; skills
   * installed from it stay installed.
   * @param request - source to remove.
   * @returns the removal.
   */
  @Remote('removeSource')
  async removeSource(request: SkillSourceTarget): Promise<SkillRemoval> {
    const id = this.sourceIdOf(request.sourceId)
    return this.exclusive(['profile', `source:${id}`], async (domain) => {
      const sources = this.currentSources()
      this.sourceOf(id)
      await this.writeSources(sources.filter(source => source.id !== id))
      await rm(this.sourceDir(id), { recursive: true, force: true })
      await domain.table('refreshes').delete(id)
      this.listings.delete(id)
      this.emitChanged()
      return { removed: true }
    })
  }

  /**
   * Refresh one source: clone a Git source into staging and replace its clone, or rescan
   * a local folder. The only operation that runs Git. A failure keeps the previous clone,
   * commit, and listing and is stored on the refresh record.
   * @param request - source to refresh.
   * @returns the refreshed source.
   */
  @Remote('refresh')
  async refresh(request: SkillSourceTarget): Promise<SkillSourceView> {
    const id = this.sourceIdOf(request.sourceId)
    return this.exclusive([`source:${id}`], async (domain) => {
      const source = this.sourceOf(id)
      const refused = this.refused.get(id)
      if (refused !== undefined) {
        throw new RemoteError('skill-catalog/invalid-source', `This source entry is refused: ${refused}`, { reason: refused })
      }
      const records = domain.table('refreshes')
      const { error: _previousError, ...previous } = records.get(id) ?? {}
      try {
        if (source.kind === 'local') {
          if (!await isDirectory(source.path)) {
            throw new RemoteError('skill-catalog/invalid-source', `The folder ${source.path} does not exist`, { reason: 'path-not-found' })
          }
          const listing = await scanSource(source.path, this.config.scanMaxDepth, this.limits, NO_SPECIALS)
          await records.put(id, { refreshedAt: new Date().toISOString() })
          this.listings.set(id, { listing, base: source.path, specials: NO_SPECIALS })
        } else {
          await this.clone(source, async (listing, specials, commit) => {
            await records.put(id, { refreshedAt: new Date().toISOString(), commit })
            this.listings.set(id, { listing, base: this.sourceDir(id), specials })
          })
        }
      } catch (error: unknown) {
        const failure = remoteErrorOf(error)
        if (failure === undefined || this.lifetime.signal.aborted) throw error
        await records.put(id, { ...previous, error: { code: failure.code, message: failure.message, failedAt: new Date().toISOString() } })
        this.emitChanged()
        throw error
      }
      this.emitChanged()
      return this.sourceView(domain, source)
    })
  }

  /**
   * Read a bundle for review: every file with its size, SHA-256, executable bit, and
   * script and binary flags, plus the tree hash `installSkill` requires.
   * @param request - source and bundle name.
   * @returns the review.
   */
  @Remote('preview')
  async preview(request: SkillBundleTarget): Promise<SkillReview> {
    const id = this.sourceIdOf(request.sourceId)
    const name = this.skillNameOf(request.name)
    return this.exclusive([`source:${id}`], async (domain) => {
      const bundle = await this.sourceBundle(domain, this.sourceOf(id), name)
      const commit = domain.table('refreshes').get(id)?.commit
      return {
        sourceId: id, name, ...commit === undefined ? {} : { commit }, treeHash: bundle.treeHash,
        files: bundle.files.map(({ path, bytes, sha256, executable, script, binary }) => ({
          path, bytes, sha256, executable, script, binary,
        })),
      }
    })
  }

  /**
   * Install the reviewed bytes of a bundle, or update a skill installed from the same
   * source, keeping its enabled state.
   * @param request - source, bundle name, and the tree hash the review showed.
   * @returns the installed skill.
   * @throws RemoteError `skill-catalog/changed-since-review` when any file changed; nothing is written.
   */
  @Remote('installSkill')
  async installSkill(request: SkillInstallRequest): Promise<InstalledSkillView> {
    const id = this.sourceIdOf(request.sourceId)
    const name = this.skillNameOf(request.name)
    return this.exclusive([`source:${id}`, `skill:${name}`], async (domain) => {
      const source = this.sourceOf(id)
      const installed = domain.table('installed')
      const current = installed.get(name)
      if (current !== undefined && current.sourceId !== id) {
        throw new RemoteError('skill-catalog/name-taken', `A skill named "${name}" is installed from source "${current.sourceId}"`, {
          name, sourceId: current.sourceId,
        })
      }
      const bundle = await this.sourceBundle(domain, source, name)
      if (bundle.treeHash !== request.treeHash) {
        throw new RemoteError('skill-catalog/changed-since-review', `The bundle "${name}" changed after its review`, { sourceId: id, name })
      }
      const record = domain.table('refreshes').get(id)
      const { skill } = bundle
      const entry: InstalledSkill = {
        name, sourceId: id,
        origin: source.kind === 'git'
          // oxlint-disable-next-line typescript/no-non-null-assertion -- A Git listing exists only after a refresh recorded its commit.
          ? { kind: 'git', url: source.url, ...source.ref === undefined ? {} : { ref: source.ref }, commit: record!.commit! }
          : { kind: 'local', path: source.path },
        treeHash: bundle.treeHash,
        files: bundle.files.map(({ path, bytes, sha256, executable }) => ({ path, bytes, sha256, executable })),
        description: skill.description,
        ...skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse },
        invocation: skill.invocation,
        installedAt: new Date().toISOString(),
        enabled: current?.enabled ?? true,
      }
      const staging = join(this.root, 'tmp', randomUUID())
      try {
        for (const file of bundle.files) {
          const target = join(staging, ...file.path.split('/'))
          await mkdir(dirname(target), { recursive: true })
          await writeFile(target, file.data)
          await chmod(target, file.executable ? 0o755 : 0o644)
        }
        await publishDirectory(staging, this.installedDir(name), join(this.root, 'tmp', randomUUID()), () => installed.put(name, entry))
      } finally {
        await rm(staging, { recursive: true, force: true })
      }
      this.modified.delete(name)
      this.notifyLedger()
      return this.installedView(entry, [])
    })
  }

  /**
   * List installed skills with their integrity status and the views where another
   * skill with the same name wins.
   * @returns the ledger entries in name order.
   */
  @Remote('installed')
  async installed(): Promise<InstalledSkillView[]> {
    const names = [...(await this.getDomain()).table('installed').keys()].sort(byCodePoint)
    const checked: { entry: InstalledSkill; modified: readonly string[] }[] = []
    for (const name of names) {
      const result = await this.exclusive([`skill:${name}`], async (domain) => {
        const entry = domain.table('installed').get(name)
        return entry === undefined ? [] : [{ entry, modified: (await this.check(entry)).modified }]
      })
      checked.push(...result)
    }
    const shadows = await this.shadows(checked.map(({ entry }) => entry.name))
    return checked.map(({ entry, modified }) => this.installedView(entry, modified, shadows.get(entry.name)))
  }

  /**
   * Show one file as source text: a file of an installed skill's managed copy, or of a
   * bundle in a source.
   * @param request - target and bundle-relative path; the path defaults to `SKILL.md`.
   * @returns the file's size, hash, and text unless it is binary.
   */
  @Remote('view')
  async view(request: SkillFileRequest): Promise<SkillFileView> {
    const path = request.path ?? 'SKILL.md'
    const { target } = request
    const name = this.skillNameOf(target.name)
    if (!isBundlePath(path)) throw outsideBundle(path)
    if (target.kind === 'installed') {
      return this.exclusive([`skill:${name}`], async (domain) => {
        const entry = this.installedEntry(domain, name)
        const dir = this.installedDir(name)
        const walk = await walkTree(dir, { skipGit: false, maxFiles: entry.files.length })
        const found = walk.entries.find(item => item.path === path && item.kind === 'file')
        if (found === undefined || !entry.files.some(file => file.path === path)) throw outsideBundle(path)
        return fileView(hashFile(path, await readFile(join(dir, ...path.split('/'))), found.executable))
      })
    }
    const id = this.sourceIdOf(target.sourceId)
    return this.exclusive([`source:${id}`], async (domain) => {
      const bundle = await this.sourceBundle(domain, this.sourceOf(id), name)
      const file = bundle.files.find(item => item.path === path)
      if (file === undefined) throw outsideBundle(path)
      return fileView(file)
    })
  }

  /**
   * Enable or disable an installed skill; files stay.
   * @param request - skill name and the new state.
   * @returns the installed skill.
   */
  @Remote('setEnabled')
  async setEnabled(request: SkillEnableRequest): Promise<InstalledSkillView> {
    const name = this.skillNameOf(request.name)
    return this.exclusive([`skill:${name}`], async (domain) => {
      const entry = { ...this.installedEntry(domain, name), enabled: request.enabled }
      await domain.table('installed').put(name, entry)
      this.notifyLedger()
      return this.installedView(entry, this.modified.get(name) ?? [])
    })
  }

  /**
   * Delete an installed skill's managed copy and ledger entry; no other path changes.
   * @param request - skill name.
   * @returns the removal.
   */
  @Remote('removeSkill')
  async removeSkill(request: InstalledSkillTarget): Promise<SkillRemoval> {
    const name = this.skillNameOf(request.name)
    return this.exclusive([`skill:${name}`], async (domain) => {
      this.installedEntry(domain, name)
      const dir = this.installedDir(name)
      const info = await lstat(dir).catch(() => undefined)
      // A link in place of the managed directory is removed itself, never followed.
      if (info !== undefined) await rm(dir, { recursive: info.isDirectory(), force: true })
      await domain.table('installed').delete(name)
      this.modified.delete(name)
      this.notifyLedger()
      return { removed: true }
    })
  }

  private async candidates(): Promise<SkillCandidate[]> {
    const domain = await this.getDomain()
    return [...domain.table('installed').entries()]
      .filter(([name, entry]) => entry.enabled && !this.modified.has(name))
      .map(([name, entry]) => ({ ...this.summaryOf(entry), rank: this.config.rank, locator: name }))
  }

  /** The registry summary of an installed skill: everything advertised comes from its ledger entry. */
  private summaryOf(entry: InstalledSkill): SkillSummary {
    const dir = this.installedDir(entry.name)
    return {
      name: entry.name, description: entry.description, ...entry.whenToUse === undefined ? {} : { whenToUse: entry.whenToUse },
      invocation: entry.invocation, source: 'catalog', provider: CATALOG_PROVIDER,
      path: join(dir, 'SKILL.md'), resourceBase: { kind: 'directory', path: dir },
    }
  }

  private load(candidate: SkillCandidate): Promise<SkillDefinition | undefined> {
    return this.exclusive([`skill:${candidate.name}`], async (domain) => {
      const entry = domain.table('installed').get(candidate.name)
      if (entry === undefined || !entry.enabled) return undefined
      const { skill } = await this.check(entry)
      if (skill === undefined) return undefined
      const parsed = parseSkillMarkdown(skill.toString('utf8'))
      // The verified bytes are the reviewed bytes, which parsed at install.
      if (!parsed.ok) return undefined
      return { ...this.summaryOf(entry), content: parsed.skill.content }
    })
  }

  /** Compare a managed copy with the ledger and update the modified flag, notifying on a change. */
  private async check(entry: InstalledSkill): Promise<Verification> {
    const result = await this.verify(entry)
    const was = this.modified.has(entry.name)
    if (result.modified.length > 0) this.modified.set(entry.name, result.modified)
    else this.modified.delete(entry.name)
    if (was !== result.modified.length > 0) this.notifyLedger()
    return result
  }

  /**
   * Find the paths where a managed copy differs from its ledger entry: a link or other
   * non-regular entry, an added or missing file, or a changed size, executable bit, or
   * SHA-256. Only files whose size matches are read.
   */
  private async verify(entry: InstalledSkill): Promise<Verification> {
    const dir = this.installedDir(entry.name)
    const expected = new Map(entry.files.map(file => [file.path, file]))
    const walk = await walkTree(dir, { skipGit: false, maxFiles: entry.files.length })
      .catch(() => ({ entries: [], truncated: false }))
    const modified = new Set<string>()
    const present = new Set<string>()
    let skill: Buffer | undefined
    for (const item of walk.entries) {
      const want = expected.get(item.path)
      if (item.kind !== 'file' || want?.bytes !== item.bytes || want.executable !== item.executable) {
        modified.add(item.path)
        continue
      }
      present.add(item.path)
      const data = await readFile(join(dir, ...item.path.split('/')))
      if (hashFile(item.path, data, item.executable).sha256 !== want.sha256) modified.add(item.path)
      else if (item.path === 'SKILL.md') skill = data
    }
    for (const path of expected.keys()) if (!present.has(path)) modified.add(path)
    const paths = [...modified].sort(byCodePoint)
    // An unchanged copy has had its SKILL.md read.
    return paths.length > 0 || skill === undefined ? { modified: paths } : { modified: paths, skill }
  }

  private async shadows(names: readonly string[]): Promise<Map<string, SkillShadow[]>> {
    const shadows = new Map<string, SkillShadow[]>()
    const record = (view: string, summaries: readonly SkillSummary[]): void => {
      for (const { name, source, provider } of summaries) {
        if (provider === CATALOG_PROVIDER || !names.includes(name)) continue
        shadows.set(name, [...shadows.get(name) ?? [], { view, source, provider }])
      }
    }
    record('global', await this.ctx.skills.list())
    const presets = this.ctx.get('agentPresets')
    if (presets === undefined) return shadows
    for (const preset of await presets.list()) {
      if (preset.broken !== undefined) continue
      try {
        await using scope = await presets.acquireScope(preset.id)
        record(preset.id, await this.ctx.skills.list({ scope: scope.key }))
      } catch (error: unknown) {
        this.ctx.logger.warn(`skill-catalog: the skills of agent preset "${preset.id}" could not be read: ${String(error)}`)
      }
    }
    return shadows
  }

  /** Clone a Git source into staging and publish it over the previous clone. */
  private async clone(
    source: Extract<SkillSourceConfig, { kind: 'git' }>,
    commit: (listing: SourceListing, specials: TreeSpecials, head: string) => Promise<void>,
  ): Promise<void> {
    const signal = this.lifetime.signal
    const git = await this.git.resolve(signal)
    const tmp = join(this.root, 'tmp')
    const staging = join(tmp, randomUUID())
    try {
      await this.git.run(git, [
        'clone', '--depth', '1', '--no-tags', '--single-branch', '--no-recurse-submodules',
        ...source.ref === undefined ? [] : ['--branch', source.ref], '--', source.url, staging,
      ], tmp, signal)
      const head = (await this.git.run(git, ['rev-parse', 'HEAD'], staging, signal)).trim()
      const specials = await this.git.specials(git, staging, signal)
      await writeFile(join(staging, '.git', SPECIALS_FILE), JSON.stringify(specials))
      const listing = await scanSource(staging, this.config.scanMaxDepth, this.limits, specials)
      await publishDirectory(staging, this.sourceDir(source.id), join(tmp, randomUUID()), () => commit(listing, specials, head))
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  }

  private async sourceView(domain: Domain<typeof skillCatalogDomain>, source: SkillSourceConfig): Promise<SkillSourceView> {
    const refresh: RefreshRecord = domain.table('refreshes').get(source.id) ?? {}
    const cached = await this.listingOf(domain, source)
    const installed = domain.table('installed')
    if ('code' in cached) return { source, refresh, bundles: [], invalid: [], unavailable: cached }
    return {
      source, refresh,
      bundles: cached.listing.valid.map(bundle => ({
        name: bundle.skill.name, description: bundle.skill.description, path: bundle.path, files: bundle.files.length,
        bytes: bundle.files.reduce((total, file) => total + file.bytes, 0), treeHash: bundle.treeHash,
        state: bundleState(installed.get(bundle.skill.name), source.id, bundle.treeHash),
      })),
      invalid: cached.listing.invalid,
    }
  }

  private async listingOf(
    domain: Domain<typeof skillCatalogDomain>, source: SkillSourceConfig,
  ): Promise<CachedListing | SkillSourceUnavailable> {
    const refused = this.refused.get(source.id)
    if (refused !== undefined) return { code: 'skill-catalog/invalid-source', message: `This source entry is refused: ${refused}` }
    const cached = this.listings.get(source.id)
    if (cached !== undefined) return cached
    if (domain.table('refreshes').get(source.id)?.refreshedAt === undefined) {
      return { listing: { valid: [], invalid: [] }, base: '', specials: NO_SPECIALS }
    }
    let scanned: CachedListing | SkillSourceUnavailable
    if (source.kind === 'local') {
      scanned = await isDirectory(source.path)
        ? {
          listing: await scanSource(source.path, this.config.scanMaxDepth, this.limits, NO_SPECIALS),
          base: source.path, specials: NO_SPECIALS,
        }
        : { code: 'skill-catalog/invalid-source', message: `The folder ${source.path} does not exist` }
    } else {
      const base = this.sourceDir(source.id)
      const specials = await readSpecials(base)
      scanned = specials === undefined
        ? { code: 'skill-catalog/refresh-required', message: 'Refresh this source to list its skills' }
        : { listing: await scanSource(base, this.config.scanMaxDepth, this.limits, specials), base, specials }
    }
    this.listings.set(source.id, scanned)
    return scanned
  }

  /** Read a listed bundle again from disk, refusing it unless every check passes. */
  private async sourceBundle(domain: Domain<typeof skillCatalogDomain>, source: SkillSourceConfig, name: string) {
    const cached = await this.listingOf(domain, source)
    // An unavailable source lists no bundles.
    if ('code' in cached) throw bundleNotFound(source.id, name)
    const listed = cached.listing.valid.find(bundle => bundle.skill.name === name)
    if (listed === undefined) {
      const invalid = cached.listing.invalid.find(bundle => bundle.name === name)
      if (invalid !== undefined) throw invalidBundle(source.id, name, [invalid.reason])
      throw bundleNotFound(source.id, name)
    }
    // The root bundle '.' joins to the base itself.
    const content = await readBundle(join(cached.base, ...listed.path.split('/')), listed.path, this.limits, cached.specials)
    if (content.files === undefined) throw invalidBundle(source.id, name, content.reasons)
    return content
  }

  private installedView(entry: InstalledSkill, modified: readonly string[], shadowedBy?: readonly SkillShadow[]): InstalledSkillView {
    return {
      ...entry,
      sourceRemoved: !this.currentSources().some(source => source.id === entry.sourceId),
      status: modified.length > 0 ? 'modified' : 'ok',
      ...modified.length > 0 ? { modifiedPaths: modified } : {},
      ...shadowedBy === undefined ? {} : { shadowedBy },
    }
  }

  private installedEntry(domain: Domain<typeof skillCatalogDomain>, name: string): InstalledSkill {
    const entry = domain.table('installed').get(name)
    if (entry === undefined) throw new RemoteError('skill-catalog/skill-not-found', `No installed skill is named "${name}"`, { name })
    return entry
  }

  private sourceOf(id: string): SkillSourceConfig {
    const source = this.currentSources().find(entry => entry.id === id)
    if (source === undefined) throw new RemoteError('skill-catalog/source-not-found', `No source has id "${id}"`, { sourceId: id })
    return source
  }

  private sourceIdOf(value: string): SkillSourceId {
    if (!isSourceId(value)) throw new RemoteError('gateway/bad-request', `"${value}" is not a skill source id`, {})
    return value
  }

  private skillNameOf(value: string): string {
    if (!isSkillName(value)) throw new RemoteError('gateway/bad-request', `"${value}" is not a skill name`, {})
    return value
  }

  /** The live `sources` snapshot. */
  private currentSources(): readonly SkillSourceConfig[] {
    return sourceConfigs(this.config.sources.get())
  }

  private sourceDir(id: string): string {
    return join(this.root, 'sources', id)
  }

  private installedDir(name: string): string {
    return join(this.root, 'installed', name)
  }

  private async writeSources(sources: readonly SkillSourceConfig[]): Promise<void> {
    const settings = this.ctx.get('settings')
    if (settings === undefined || this.entryId === undefined) {
      throw new Error('skill-catalog: changing sources requires the settings service and a profile entry')
    }
    await settings.update(this.entryId, { sources })
  }

  /** Recheck the sources after a live profile edit; a refused entry is listed as unavailable and never refreshed. */
  private revalidate(): void {
    const sources = this.currentSources()
    this.refused = new Map(refusedSources(sources, this.config.allowedGitProtocols).map(({ id, reason }) => [id, reason]))
    this.listings.clear()
  }

  /** Create the managed root, empty staging and the hooks directory, and delete clones of removed sources. */
  private async prepareRoot(): Promise<void> {
    for (const dir of ['tmp', 'empty-hooks']) await rm(join(this.root, dir), { recursive: true, force: true })
    for (const dir of ['sources', 'installed', 'tmp', 'empty-hooks']) await mkdir(join(this.root, dir), { recursive: true })
    const clones = new Set<string>(this.currentSources().filter(source => source.kind === 'git').map(source => source.id))
    for (const name of await readdir(join(this.root, 'sources'))) {
      if (!clones.has(name)) await rm(join(this.root, 'sources', name), { recursive: true, force: true })
    }
  }

  /**
   * Run work after initialization under the given locks, in order; a call queued at
   * disposal rejects instead of starting.
   */
  private async exclusive<T>(keys: readonly string[], work: (domain: Domain<typeof skillCatalogDomain>) => Promise<T>): Promise<T> {
    const domain = await this.getDomain()
    const run = keys.reduceRight<() => Promise<T>>((inner, key) => () => this.locks.run(key, inner), async () => {
      this.lifetime.signal.throwIfAborted()
      return work(domain)
    })
    const pending = run()
    this.inflight.add(pending)
    try {
      return await pending
    } finally {
      this.inflight.delete(pending)
    }
  }

  private async getDomain(): Promise<Domain<typeof skillCatalogDomain>> {
    this.lifetime.signal.throwIfAborted()
    await this.initialized
    return this.ready
  }

  private notifyLedger(): void {
    this.control?.invalidate()
    this.emitChanged()
  }

  /** Dispatch `skill-catalog/changed` after a committed change, containing listener failures. */
  private emitChanged(): void {
    try {
      this.ctx.emit('skill-catalog/changed')
    } catch (error: unknown) {
      this.ctx.logger.warn(`skill-catalog: skill-catalog/changed listener failed: ${String(error)}`)
    }
  }
}

function bundleState(entry: InstalledSkill | undefined, sourceId: string, treeHash: string): SkillBundleState {
  if (entry === undefined) return 'absent'
  if (entry.sourceId !== sourceId) return 'name-taken'
  return entry.treeHash === treeHash ? 'installed' : 'update'
}

function fileView(file: { path: string; bytes: number; sha256: string; binary: boolean; data: Buffer }): SkillFileView {
  return {
    path: file.path, bytes: file.bytes, sha256: file.sha256, binary: file.binary,
    ...file.binary ? {} : { text: file.data.toString('utf8') },
  }
}

function outsideBundle(path: string): RemoteError<'skill-catalog/path-outside-bundle'> {
  return new RemoteError('skill-catalog/path-outside-bundle', `"${path}" is not a file of this skill`, { path })
}

function bundleNotFound(sourceId: SkillSourceId, name: string): RemoteError<'skill-catalog/bundle-not-found'> {
  return new RemoteError('skill-catalog/bundle-not-found', `Source "${sourceId}" lists no skill "${name}"`, { sourceId, name })
}

function invalidBundle(sourceId: string, name: string, reasons: readonly string[]): RemoteError<'skill-catalog/invalid-bundle'> {
  return new RemoteError('skill-catalog/invalid-bundle', `The bundle "${name}" is refused: ${reasons.join(', ')}`, {
    sourceId, name, reasons: reasons as never,
  })
}

async function isDirectory(path: string): Promise<boolean> {
  return stat(path).then(info => info.isDirectory(), () => false)
}

/** Read a clone's link and submodule sidecar; a missing or malformed sidecar means the clone needs a refresh. */
async function readSpecials(clone: string): Promise<TreeSpecials | undefined> {
  try {
    const value: unknown = JSON.parse(await readFile(join(clone, '.git', SPECIALS_FILE), 'utf8'))
    const { links, submodules } = value as Partial<TreeSpecials>
    const strings = (list: unknown): list is string[] => Array.isArray(list) && list.every(item => typeof item === 'string')
    return strings(links) && strings(submodules) ? { links, submodules } : undefined
  } catch {
    return undefined
  }
}

export default SkillCatalogService
