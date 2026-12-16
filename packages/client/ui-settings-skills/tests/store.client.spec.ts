/**
 * The controller behind the section: reads that coalesce, actions under pending keys,
 * and a review or viewer that ignores stale replies.
 */
import { describe, expect, it, vi } from 'vitest'
import { RemoteError } from '@squidharness/squid-client-test-runtime'
import { SkillsController } from '../src/client/skills-store.ts'
import { installedSkill, reviewOf, sid, skillFile, sourceView } from './data.client.ts'

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })
const refused = (code: string, message: string, details: object = {}) =>
  Promise.resolve({ ok: false as const, error: new RemoteError(code as never, message, details as never) })

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function bench() {
  const remote = {
    sources: vi.fn(() => ok([sourceView('team')])),
    installed: vi.fn(() => ok([installedSkill('pdf-tools')])),
    addSource: vi.fn(() => ok(sourceView('new'))),
    removeSource: vi.fn(() => ok({ removed: true })),
    refresh: vi.fn(() => ok(sourceView('team'))),
    setEnabled: vi.fn(() => ok(installedSkill('pdf-tools'))),
    removeSkill: vi.fn(() => ok({ removed: true })),
    preview: vi.fn(() => ok(reviewOf())),
    view: vi.fn(() => ok(skillFile())),
    installSkill: vi.fn(() => ok(installedSkill('pdf-tools'))),
  }
  const controller = new SkillsController({ remote: { skillCatalog: remote } } as never)
  return { remote, controller, state: () => controller.store.getSnapshot() }
}

describe('reads', () => {
  it('loads sources and installed skills, showing loading only before the first read', async () => {
    const { controller, remote, state } = bench()
    const sources = deferred<Awaited<ReturnType<typeof remote.sources>>>()
    remote.sources.mockReturnValueOnce(sources.promise)

    const first = controller.load()
    expect(state().status).toBe('loading')
    sources.resolve({ ok: true, value: [sourceView('team')] })
    await first
    expect(state()).toMatchObject({ status: 'ready', error: null, sources: [sourceView('team')], installed: [installedSkill('pdf-tools')] })

    remote.sources.mockReturnValueOnce(sources.promise)
    const statuses: string[] = []
    const unsubscribe = controller.store.subscribe(() => { statuses.push(state().status) })
    await controller.load()
    unsubscribe()
    expect(statuses.every(status => status === 'ready')).toBe(true)
  })

  it.each(['sources', 'installed'] as const)('reports a failed %s read', async (method) => {
    const { controller, remote, state } = bench()
    remote[method].mockReturnValueOnce(refused('gateway/internal', 'The Host is unreachable') as never)

    await controller.load()

    expect(state()).toMatchObject({ status: 'error', error: { code: 'gateway/internal', message: 'The Host is unreachable' } })
  })

  it('runs one more read when asked during a read, and no more', async () => {
    const { controller, remote } = bench()
    const sources = deferred<Awaited<ReturnType<typeof remote.sources>>>()
    remote.sources.mockReturnValueOnce(sources.promise)

    const first = controller.load()
    const second = controller.load()
    const third = controller.load()
    expect(second).toBe(first)
    expect(third).toBe(first)
    sources.resolve({ ok: true, value: [] })
    await first

    expect(remote.sources).toHaveBeenCalledTimes(2)
  })

  it('reads again on a pushed change only once the section has been opened', async () => {
    const { controller, remote } = bench()

    await controller.refetch()
    expect(remote.sources).not.toHaveBeenCalled()

    await controller.load()
    await controller.refetch()
    expect(remote.sources).toHaveBeenCalledTimes(2)
  })
})

describe('actions', () => {
  it('holds a pending key while an action runs, then reads again', async () => {
    const { controller, remote, state } = bench()
    const removal = deferred<Awaited<ReturnType<typeof remote.removeSource>>>()
    remote.removeSource.mockReturnValueOnce(removal.promise)

    const running = controller.removeSource(sid('team'))
    expect(state().pending).toEqual(['source:team'])
    removal.resolve({ ok: true, value: { removed: true } })
    await running

    expect(remote.removeSource).toHaveBeenCalledWith({ sourceId: 'team' })
    expect(state()).toMatchObject({ pending: [], notice: null, status: 'ready' })
  })

  it('keeps a refusal as the notice and still reads again, and the next action clears it', async () => {
    const { controller, remote, state } = bench()
    remote.refresh.mockReturnValueOnce(refused('skill-catalog/git-unavailable', 'Git is missing') as never)

    await controller.refresh(sid('team'))
    expect(remote.refresh).toHaveBeenCalledWith({ sourceId: 'team' })
    expect(state()).toMatchObject({ pending: [], notice: { code: 'skill-catalog/git-unavailable' } })
    expect(remote.sources).toHaveBeenCalledOnce()

    await controller.setEnabled('pdf-tools', false)
    expect(remote.setEnabled).toHaveBeenCalledWith({ name: 'pdf-tools', enabled: false })
    expect(state().notice).toBeNull()

    await controller.remove('pdf-tools')
    expect(remote.removeSkill).toHaveBeenCalledWith({ name: 'pdf-tools' })
  })

  it('returns a refused source to the form and reads again after a saved one', async () => {
    const { controller, remote } = bench()
    remote.addSource.mockReturnValueOnce(refused('skill-catalog/invalid-source', 'refused', { reason: 'duplicate' }) as never)

    expect(await controller.addSource({ kind: 'local', path: '/srv/skills' }))
      .toEqual({ code: 'skill-catalog/invalid-source', message: 'refused', details: { reason: 'duplicate' } })
    expect(remote.sources).not.toHaveBeenCalled()

    expect(await controller.addSource({ kind: 'git', url: 'https://example.com/team.git' })).toBeNull()
    expect(remote.sources).toHaveBeenCalledOnce()
  })
})

describe('review', () => {
  it('AC-4: opens a review with its SKILL.md and shows other files on request', async () => {
    const { controller, remote, state } = bench()

    const opening = controller.openReview(sid('team'), 'pdf-tools')
    expect(state().review).toEqual({ sourceId: 'team', name: 'pdf-tools', review: null, file: null, installing: false, changed: false, error: null })
    await opening
    expect(remote.preview).toHaveBeenCalledWith({ sourceId: 'team', name: 'pdf-tools' })
    expect(remote.view).toHaveBeenCalledWith({ target: { kind: 'source', sourceId: 'team', name: 'pdf-tools' }, path: 'SKILL.md' })
    expect(state().review).toMatchObject({ review: reviewOf(), file: skillFile() })

    remote.view.mockReturnValueOnce(ok(skillFile({ path: 'scripts/fill.py', text: 'print(1)\n' })))
    await controller.openReviewFile('scripts/fill.py')
    expect(state().review?.file?.path).toBe('scripts/fill.py')

    remote.view.mockReturnValueOnce(refused('skill-catalog/path-outside-bundle', 'No such file', { path: 'x' }) as never)
    await controller.openReviewFile('x')
    expect(state().review).toMatchObject({ file: { path: 'scripts/fill.py' }, error: { code: 'skill-catalog/path-outside-bundle' } })
  })

  it('AC-4: shows a refused preview and reads no file', async () => {
    const { controller, remote, state } = bench()
    remote.preview.mockReturnValueOnce(refused('skill-catalog/invalid-bundle', 'refused', { sourceId: 'team', name: 'x', reasons: ['too-large'] }) as never)

    await controller.openReview(sid('team'), 'x')

    expect(state().review).toMatchObject({ review: null, error: { code: 'skill-catalog/invalid-bundle' } })
    expect(remote.view).not.toHaveBeenCalled()
  })

  it('AC-4: ignores a preview or a file that arrives after the review closed or moved on', async () => {
    const { controller, remote, state } = bench()
    const preview = deferred<Awaited<ReturnType<typeof remote.preview>>>()
    remote.preview.mockReturnValueOnce(preview.promise)
    const opening = controller.openReview(sid('team'), 'pdf-tools')
    controller.closeReview()
    preview.resolve({ ok: true, value: reviewOf() })
    await opening
    expect(state().review).toBeNull()

    const file = deferred<Awaited<ReturnType<typeof remote.view>>>()
    remote.view.mockReturnValueOnce(file.promise)
    const second = controller.openReview(sid('team'), 'pdf-tools')
    await vi.waitFor(() => { expect(remote.view).toHaveBeenCalledOnce() })
    const third = controller.openReview(sid('team'), 'zip')
    file.resolve({ ok: true, value: skillFile() })
    await Promise.all([second, third])
    expect(state().review).toMatchObject({ name: 'zip', file: skillFile() })
    expect(remote.view).toHaveBeenCalledTimes(2)
  })

  it('AC-4: reads no file while no review is open', async () => {
    const { controller, remote } = bench()

    await controller.openReviewFile('SKILL.md')

    expect(remote.view).not.toHaveBeenCalled()
  })

  it('AC-4: installs the reviewed tree hash, then closes the review and reads again', async () => {
    const { controller, remote, state } = bench()
    await controller.openReview(sid('team'), 'pdf-tools')

    await controller.confirmInstall()

    expect(remote.installSkill).toHaveBeenCalledWith({ sourceId: 'team', name: 'pdf-tools', treeHash: 'tree-pdf-tools' })
    expect(state().review).toBeNull()
    expect(remote.sources).toHaveBeenCalledOnce()
  })

  it('AC-4: a bundle changed since the review reloads the review instead of installing', async () => {
    const { controller, remote, state } = bench()
    await controller.openReview(sid('team'), 'pdf-tools')
    remote.installSkill.mockReturnValueOnce(refused('skill-catalog/changed-since-review', 'changed', { sourceId: 'team', name: 'pdf-tools' }) as never)
    remote.preview.mockReturnValueOnce(ok(reviewOf({ treeHash: 'tree-new' })))

    await controller.confirmInstall()

    expect(remote.preview).toHaveBeenCalledTimes(2)
    expect(state().review).toMatchObject({ changed: true, installing: false, error: null, review: { treeHash: 'tree-new' } })
    expect(remote.sources).not.toHaveBeenCalled()
  })

  it('AC-4: another refusal stays on the open review', async () => {
    const { controller, remote, state } = bench()
    await controller.openReview(sid('team'), 'pdf-tools')
    remote.installSkill.mockReturnValueOnce(refused('skill-catalog/name-taken', 'taken', { name: 'pdf-tools', sourceId: 'other' }) as never)

    await controller.confirmInstall()

    expect(state().review).toMatchObject({ installing: false, error: { code: 'skill-catalog/name-taken' } })
  })

  it('AC-4: confirms nothing without a loaded review or while an install runs, and ignores an install reply after closing', async () => {
    const { controller, remote, state } = bench()
    await controller.confirmInstall()
    const preview = deferred<Awaited<ReturnType<typeof remote.preview>>>()
    remote.preview.mockReturnValueOnce(preview.promise)
    const opening = controller.openReview(sid('team'), 'pdf-tools')
    await controller.confirmInstall()
    expect(remote.installSkill).not.toHaveBeenCalled()
    preview.resolve({ ok: true, value: reviewOf() })
    await opening

    const install = deferred<Awaited<ReturnType<typeof remote.installSkill>>>()
    remote.installSkill.mockReturnValueOnce(install.promise)
    const installing = controller.confirmInstall()
    expect(state().review?.installing).toBe(true)
    await controller.confirmInstall()
    expect(remote.installSkill).toHaveBeenCalledOnce()
    controller.closeReview()
    install.resolve({ ok: true, value: installedSkill('pdf-tools') })
    await installing

    expect(state().review).toBeNull()
    expect(remote.sources).not.toHaveBeenCalled()
  })
})

describe('viewer', () => {
  it('AC-10: opens an installed skill at SKILL.md and shows other files on request', async () => {
    const { controller, remote, state } = bench()

    await controller.openViewer('pdf-tools')
    expect(remote.view).toHaveBeenCalledWith({ target: { kind: 'installed', name: 'pdf-tools' }, path: 'SKILL.md' })
    expect(state().viewer).toEqual({ name: 'pdf-tools', file: skillFile(), error: null })

    remote.view.mockReturnValueOnce(refused('skill-catalog/skill-not-found', 'gone', { name: 'pdf-tools' }) as never)
    await controller.openViewerFile('scripts/run.sh')
    expect(state().viewer).toMatchObject({ file: skillFile(), error: { code: 'skill-catalog/skill-not-found' } })

    controller.closeViewer()
    expect(state().viewer).toBeNull()
  })

  it('AC-10: reads no file while no viewer is open, and ignores a file that arrives after closing', async () => {
    const { controller, remote, state } = bench()
    await controller.openViewerFile('SKILL.md')
    expect(remote.view).not.toHaveBeenCalled()

    const file = deferred<Awaited<ReturnType<typeof remote.view>>>()
    remote.view.mockReturnValueOnce(file.promise)
    const opening = controller.openViewer('pdf-tools')
    controller.closeViewer()
    file.resolve({ ok: true, value: skillFile() })
    await opening

    expect(state().viewer).toBeNull()
  })
})
