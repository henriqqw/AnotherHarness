/** Sources, installed skills, the install review, and the file viewer behind the Skills section. */
import type { Context } from '@anotherharness/cordis'
import type {
  InstalledSkillView, RemoteFailure, RemoteResult, SkillFileView, SkillReview, SkillSourceId, SkillSourceRequest, SkillSourceView,
} from '@anotherharness/ah-api-remotes/client'
import { createSnapshotStore, type SnapshotStore } from '@anotherharness/ah-client-store'

/** A refused Remote call, kept for the section to word. */
export interface SkillsFailure {
  readonly code: string
  readonly message: string
  readonly details?: unknown
}

/** The open install review of one bundle. */
export interface SkillReviewState {
  readonly sourceId: SkillSourceId
  readonly name: string
  /** The Host's review, or null while it loads. */
  readonly review: SkillReview | null
  /** The file shown as text. */
  readonly file: SkillFileView | null
  readonly installing: boolean
  /** True when this review reopened because the bundle changed after the previous one. */
  readonly changed: boolean
  readonly error: SkillsFailure | null
}

/** The open viewer of one installed skill. */
export interface SkillViewerState {
  readonly name: string
  readonly file: SkillFileView | null
  readonly error: SkillsFailure | null
}

/** Section state. */
export interface SkillsSectionState {
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  /** Why the last read failed. */
  readonly error: SkillsFailure | null
  readonly sources: readonly SkillSourceView[]
  readonly installed: readonly InstalledSkillView[]
  /** Keys of actions in flight: `refresh:<id>`, `source:<id>`, `skill:<name>`. */
  readonly pending: readonly string[]
  /** The last refused action, cleared by the next one. */
  readonly notice: SkillsFailure | null
  readonly review: SkillReviewState | null
  readonly viewer: SkillViewerState | null
}

const INITIAL: SkillsSectionState = {
  status: 'idle', error: null, sources: [], installed: [], pending: [], notice: null, review: null, viewer: null,
}

const failureOf = (error: RemoteFailure): SkillsFailure => ({ code: error.code, message: error.message, details: error.details })

/** Reads the catalog, runs its actions, and holds the review and the viewer. */
export class SkillsController {
  /** Observable section state. */
  readonly store: SnapshotStore<SkillsSectionState> = createSnapshotStore(INITIAL)
  private loading: Promise<void> | undefined
  private stale = false
  private reviewRequest = 0
  private viewerRequest = 0

  constructor(private readonly ctx: Context) {}

  private get remote() { return this.ctx.remote.skillCatalog }

  private set(patch: Partial<SkillsSectionState>): void { this.store.set({ ...this.store.getSnapshot(), ...patch }) }

  /**
   * Read the sources and the installed skills. A call during a read runs one more read after it,
   * so a change announced mid-read is never lost.
   * @returns once the reads settle.
   */
  load(): Promise<void> {
    if (this.loading !== undefined) {
      this.stale = true
      return this.loading
    }
    this.loading = (async () => {
      do {
        await this.read()
      } while (this.takeStale())
    })().finally(() => { this.loading = undefined })
    return this.loading
  }

  /** Whether a load arrived during the last read, clearing the mark. */
  private takeStale(): boolean {
    const stale = this.stale
    this.stale = false
    return stale
  }

  /**
   * Read again after a pushed change, but only once the section has been opened.
   * @returns once the reads settle.
   */
  async refetch(): Promise<void> {
    if (this.store.getSnapshot().status !== 'idle') await this.load()
  }

  private async read(): Promise<void> {
    if (this.store.getSnapshot().status === 'idle') this.set({ status: 'loading' })
    const [sources, installed] = await Promise.all([this.remote.sources(), this.remote.installed()])
    if (!sources.ok) {
      this.set({ status: 'error', error: failureOf(sources.error) })
    } else if (!installed.ok) {
      this.set({ status: 'error', error: failureOf(installed.error) })
    } else {
      this.set({ status: 'ready', error: null, sources: sources.value, installed: installed.value })
    }
  }

  /** Run one action under its pending key, keep a refusal as the notice, and read again: a refusal can change state too. */
  private async act<T>(key: string, call: () => Promise<RemoteResult<T>>): Promise<void> {
    this.set({ pending: [...this.store.getSnapshot().pending, key], notice: null })
    const result = await call()
    this.set({
      pending: this.store.getSnapshot().pending.filter(pending => pending !== key),
      ...result.ok ? {} : { notice: failureOf(result.error) },
    })
    await this.load()
  }

  /**
   * Save a new source.
   * @param request - Git URL with an optional ref, or an absolute folder path.
   * @returns the refusal to show beside the form, or null once the source is saved.
   */
  async addSource(request: SkillSourceRequest): Promise<SkillsFailure | null> {
    const result = await this.remote.addSource(request)
    if (!result.ok) return failureOf(result.error)
    await this.load()
    return null
  }

  /**
   * Remove a source and its downloaded copy; skills installed from it stay.
   * @param sourceId - source to remove.
   * @returns once the removal and the next read settle.
   */
  removeSource(sourceId: SkillSourceId): Promise<void> {
    return this.act(`source:${sourceId}`, () => this.remote.removeSource({ sourceId }))
  }

  /**
   * Refresh one source: Git runs for a Git source, a folder is scanned again.
   * @param sourceId - source to refresh.
   * @returns once the refresh and the next read settle.
   */
  refresh(sourceId: SkillSourceId): Promise<void> {
    return this.act(`refresh:${sourceId}`, () => this.remote.refresh({ sourceId }))
  }

  /**
   * Enable or disable an installed skill.
   * @param name - installed skill.
   * @param enabled - the new state.
   * @returns once the change and the next read settle.
   */
  setEnabled(name: string, enabled: boolean): Promise<void> {
    return this.act(`skill:${name}`, () => this.remote.setEnabled({ name, enabled }))
  }

  /**
   * Delete an installed skill's managed copy.
   * @param name - installed skill.
   * @returns once the removal and the next read settle.
   */
  remove(name: string): Promise<void> {
    return this.act(`skill:${name}`, () => this.remote.removeSkill({ name }))
  }

  /**
   * Open the review of one bundle, showing its SKILL.md.
   * @param sourceId - source listing the bundle.
   * @param name - bundle name.
   * @param changed - whether the previous review went stale before its install.
   * @returns once the review and SKILL.md settle; a review closed or replaced meanwhile is ignored.
   */
  async openReview(sourceId: SkillSourceId, name: string, changed = false): Promise<void> {
    const request = ++this.reviewRequest
    this.set({ review: { sourceId, name, review: null, file: null, installing: false, changed, error: null } })
    const review = await this.remote.preview({ sourceId, name })
    if (request !== this.reviewRequest) return
    if (!review.ok) {
      this.patchReview({ error: failureOf(review.error) })
      return
    }
    this.patchReview({ review: review.value })
    await this.showReviewFile('SKILL.md', request)
  }

  /**
   * Show another file of the open review as text.
   * @param path - bundle-relative path.
   * @returns once the file settles.
   */
  async openReviewFile(path: string): Promise<void> {
    await this.showReviewFile(path, this.reviewRequest)
  }

  private async showReviewFile(path: string, request: number): Promise<void> {
    const current = this.store.getSnapshot().review
    if (current === null) return
    const file = await this.remote.view({ target: { kind: 'source', sourceId: current.sourceId, name: current.name }, path })
    if (request !== this.reviewRequest) return
    this.patchReview(file.ok ? { file: file.value, error: null } : { error: failureOf(file.error) })
  }

  /**
   * Install the reviewed bundle; when it changed since the review, the review reloads instead.
   * @returns once the install, or the reloaded review, settles.
   */
  async confirmInstall(): Promise<void> {
    const current = this.store.getSnapshot().review
    if (current === null || current.review === null || current.installing) return
    const request = this.reviewRequest
    this.patchReview({ installing: true, error: null })
    const result = await this.remote.installSkill({ sourceId: current.sourceId, name: current.name, treeHash: current.review.treeHash })
    if (request !== this.reviewRequest) return
    if (result.ok) {
      this.closeReview()
      await this.load()
    } else if (result.error.code === 'skill-catalog/changed-since-review') {
      await this.openReview(current.sourceId, current.name, true)
    } else {
      this.patchReview({ installing: false, error: failureOf(result.error) })
    }
  }

  /** Close the review; replies that arrive later are ignored. */
  closeReview(): void {
    this.reviewRequest++
    this.set({ review: null })
  }

  private patchReview(patch: Partial<SkillReviewState>): void {
    // oxlint-disable-next-line typescript/no-non-null-assertion -- Only the request that opened the review patches it.
    this.set({ review: { ...this.store.getSnapshot().review!, ...patch } })
  }

  /**
   * Open an installed skill's SKILL.md with its file list.
   * @param name - installed skill.
   * @returns once SKILL.md settles.
   */
  async openViewer(name: string): Promise<void> {
    const request = ++this.viewerRequest
    this.set({ viewer: { name, file: null, error: null } })
    await this.showViewerFile('SKILL.md', request)
  }

  /**
   * Show another file of the open viewer.
   * @param path - bundle-relative path.
   * @returns once the file settles.
   */
  async openViewerFile(path: string): Promise<void> {
    await this.showViewerFile(path, this.viewerRequest)
  }

  private async showViewerFile(path: string, request: number): Promise<void> {
    const current = this.store.getSnapshot().viewer
    if (current === null) return
    const file = await this.remote.view({ target: { kind: 'installed', name: current.name }, path })
    if (request !== this.viewerRequest) return
    const patch = file.ok ? { file: file.value, error: null } : { error: failureOf(file.error) }
    this.set({ viewer: { ...current, ...patch } })
  }

  /** Close the viewer; replies that arrive later are ignored. */
  closeViewer(): void {
    this.viewerRequest++
    this.set({ viewer: null })
  }
}
