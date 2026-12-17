/** specs/workspace/0006 AC-3: `git status --porcelain=v2` output parses into heads and VS Code's change groups. */
import { describe, expect, it } from 'vitest'
import { groupRecords, parseStatusV2 } from '../src/index.ts'

const SHA = 'a'.repeat(40)
const MODE = '100644 100644 100644'
const HASHES = `${'b'.repeat(40)} ${'c'.repeat(40)}`

/** Join records as `-z` prints them: each one NUL-terminated. */
function z(...records: string[]): string {
  return records.map(record => `${record}\0`).join('')
}

describe('porcelain v2 parser (AC-3)', () => {
  it('reads every record type, paths with spaces, and a rename\'s source field', () => {
    const parsed = parseStatusV2(z(
      `# branch.oid ${SHA}`,
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -1',
      '# stash 3',
      '# future.header ignored',
      `1 .M N... ${MODE} ${HASHES} sub/a.txt`,
      `1 A. N... 000000 100644 100644 ${'0'.repeat(40)} ${'c'.repeat(40)} added file.txt`,
      `1 MD N... ${MODE} ${HASHES} both.txt`,
      `1 .T N... ${MODE} ${HASHES} link`,
      `2 R. N... ${MODE} ${HASHES} R100 dir with space/new name.txt`, 'old.txt',
      `2 C. N... ${MODE} ${HASHES} C75 copy.txt`, 'source.txt',
      `1 .M SC.. 160000 160000 160000 ${HASHES} vendor/lib`,
      `u UU N... ${MODE} 100644 ${HASHES} ${'d'.repeat(40)} conflicted.txt`,
      `u AA N... 000000 100644 100644 100644 ${HASHES} ${'d'.repeat(40)} both added.txt`,
      '? untracked dir/file.txt',
      '! ignored.log',
    ), 100)
    expect(parsed.head).toEqual({ kind: 'branch', name: 'main', upstream: 'origin/main', ahead: 2, behind: 1 })
    expect(parsed.stashCount).toBe(3)
    expect(parsed.truncated).toBe(false)
    expect(groupRecords(parsed.records)).toEqual({
      merge: [
        { path: 'conflicted.txt', status: 'conflicted', conflict: 'UU' },
        { path: 'both added.txt', status: 'conflicted', conflict: 'AA' },
      ],
      index: [
        { path: 'added file.txt', status: 'added' },
        { path: 'both.txt', status: 'modified' },
        { path: 'dir with space/new name.txt', origPath: 'old.txt', status: 'renamed' },
        { path: 'copy.txt', origPath: 'source.txt', status: 'copied' },
      ],
      workingTree: [
        { path: 'sub/a.txt', status: 'modified' },
        { path: 'both.txt', status: 'deleted' },
        { path: 'link', status: 'type-changed' },
        { path: 'vendor/lib', status: 'modified', submodule: true },
        { path: 'untracked dir/file.txt', status: 'untracked' },
      ],
    })
  })

  it('reads detached, unborn and upstream-less heads', () => {
    expect(parseStatusV2(z(`# branch.oid ${SHA}`, '# branch.head (detached)'), 10).head).toEqual({ kind: 'detached', commit: 'aaaaaaa' })
    expect(parseStatusV2(z('# branch.oid (initial)', '# branch.head main'), 10).head).toEqual({ kind: 'unborn', name: 'main' })
    expect(parseStatusV2(z(`# branch.oid ${SHA}`, '# branch.head topic'), 10)).toEqual({
      head: { kind: 'branch', name: 'topic' }, stashCount: 0, records: [], truncated: false,
    })
    // An upstream whose commit is not local prints no ahead/behind line.
    expect(parseStatusV2(z(`# branch.oid ${SHA}`, '# branch.head topic', '# branch.upstream origin/gone'), 10).head)
      .toEqual({ kind: 'branch', name: 'topic', upstream: 'origin/gone' })
  })

  it('keeps the first records up to the limit and reports truncation', () => {
    const parsed = parseStatusV2(z(`# branch.oid ${SHA}`, '# branch.head main', '? a', '? b', '? c'), 2)
    expect(parsed.records.map(record => record.path)).toEqual(['a', 'b'])
    expect(parsed.truncated).toBe(true)
  })

  it('rejects output the format does not define', () => {
    const head = z(`# branch.oid ${SHA}`, '# branch.head main')
    expect(() => parseStatusV2('', 10)).toThrow('no branch headers')
    expect(() => parseStatusV2(`${head}X what\0`, 10)).toThrow('unknown record')
    expect(() => parseStatusV2(`${head}1 .M N...\0`, 10)).toThrow('fewer than 9 fields')
    expect(() => parseStatusV2(`${head}2 R. N... ${MODE} ${HASHES} R100 new.txt\0`, 10)).toThrow('no source path')
    expect(() => groupRecords([{ kind: 'unmerged', xy: 'MM', path: 'x', submodule: false }])).toThrow('unknown conflict')
    expect(() => groupRecords([{ kind: 'ordinary', xy: '.X', path: 'x', submodule: false }])).toThrow('unknown change letter')
  })
})
