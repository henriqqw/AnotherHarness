/**
 * File modes that only POSIX file systems have: executable bits and FIFOs. `lstat`, `chmod`,
 * and `rename` are wrapped so the same checks run on Windows, which reports neither.
 */
import { chmod } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { catalogHarness, failure, scratch, skillText, sourceId, writeTree } from './harness.ts'

const modes = vi.hoisted(() => ({ executable: new Set<string>(), fifo: new Set<string>() }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const path = await import('node:path')
  return {
    ...actual,
    chmod: async (target: string, mode: number): Promise<void> => {
      if ((mode & 0o111) === 0) modes.executable.delete(path.resolve(target))
      else modes.executable.add(path.resolve(target))
      await actual.chmod(target, mode)
    },
    // A mode belongs to the file, so it moves with a renamed file or directory.
    rename: async (from: string, to: string): Promise<void> => {
      await actual.rename(from, to)
      const [source, destination] = [path.resolve(from), path.resolve(to)]
      for (const set of [modes.executable, modes.fifo]) {
        for (const key of [...set].filter(key => key === source || key.startsWith(`${source}${path.sep}`))) {
          set.delete(key)
          set.add(`${destination}${key.slice(source.length)}`)
        }
      }
    },
    lstat: async (target: string, options?: { bigint?: false }) => {
      const info = await actual.lstat(target, options)
      const key = path.resolve(target)
      // S_IFIFO in place of the file type bits; the permission bits stay.
      if (modes.fifo.has(key)) info.mode = (info.mode & ~0o170000) | 0o010000
      else if (info.isFile()) info.mode = modes.executable.has(key) ? info.mode | 0o111 : info.mode & ~0o111
      return info
    },
  }
})

describe('skill catalog POSIX file modes', () => {
  it('AC-5: the reviewed executable bits reach the managed copy, and a changed bit marks the skill modified', async () => {
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, { 'tool/SKILL.md': skillText('tool'), 'tool/run': 'echo hi\n', 'tool/notes.md': 'Notes.\n' })
    modes.executable.add(resolve(folder, 'tool', 'run'))
    const { catalog, ctx, root } = await catalogHarness({ config: { sources: [{ id: 'mine', kind: 'local', path: folder }] } })
    await catalog.refresh({ sourceId: sourceId('mine') })
    const review = await catalog.preview({ sourceId: sourceId('mine'), name: 'tool' })
    expect(review.files.find(file => file.path === 'run')).toMatchObject({ executable: true, script: true })
    expect(review.files.find(file => file.path === 'notes.md')).toMatchObject({ executable: false, script: false })
    const installed = await catalog.installSkill({ sourceId: sourceId('mine'), name: 'tool', treeHash: review.treeHash })
    expect(installed.files.map(file => [file.path, file.executable])).toEqual([['SKILL.md', false], ['notes.md', false], ['run', true]])
    const managed = join(root, 'installed', 'tool')
    expect([...modes.executable].filter(path => path.startsWith(resolve(managed)))).toEqual([resolve(managed, 'run')])
    expect(await catalog.installed()).toMatchObject([{ name: 'tool', status: 'ok' }])
    await chmod(join(managed, 'run'), 0o644)
    expect(await catalog.installed()).toMatchObject([{ name: 'tool', status: 'modified', modifiedPaths: ['run'] }])
    expect(await ctx.skills.list()).toEqual([])
  })

  it('AC-11: a FIFO or other special file makes the bundle invalid, and preview refuses it', async () => {
    const folder = scratch('squid-skill-catalog-local-')
    writeTree(folder, { 'piped/SKILL.md': skillText('piped'), 'piped/queue': '', 'fine/SKILL.md': skillText('fine') })
    modes.fifo.add(resolve(folder, 'piped', 'queue'))
    const { catalog } = await catalogHarness({ config: { sources: [{ id: 'mine', kind: 'local', path: folder }] } })
    const view = await catalog.refresh({ sourceId: sourceId('mine') })
    expect(view.bundles.map(bundle => bundle.name)).toEqual(['fine'])
    expect(view.invalid).toEqual([{ path: 'piped', name: 'piped', reason: 'special-file' }])
    expect((await failure(catalog.preview({ sourceId: sourceId('mine'), name: 'piped' }))).details).toMatchObject({ reasons: ['special-file'] })
  })
})
