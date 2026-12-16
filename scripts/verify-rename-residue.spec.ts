import { describe, expect, it } from 'vitest'
import { findRenameResidue } from './verify-rename-residue.ts'

describe('findRenameResidue (AC-8)', () => {
  it('reports each old spelling outside the allowlist', () => {
    const text = [
      "import x from '@anotherharness/ah-tool-bash'",
      'export AH_HOME=/data',
      'the ah-shell package',
      'data lives in ~/.ah',
      'You are an AI agent powered by AnotherHarness.',
      'clean line using @squidharness/squid-tool-bash and SQUID_HOME',
    ].join('\n')
    expect(findRenameResidue('packages/x/src/index.ts', text).map(item => item.line)).toEqual([1, 2, 3, 4, 5])
  })

  it('passes renamed text, persisted identifiers, repository URLs, and digests', () => {
    const text = [
      "source: { kind: 'ah-session-title-llm' }",
      'https://github.com/henriqqw/AnotherHarness/issues',
      'integrity: sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==',
      'squid --profile web',
    ].join('\n')
    expect(findRenameResidue('packages/x/src/index.ts', text)).toEqual([])
  })

  it('skips frozen records and released data', () => {
    expect(findRenameResidue('docs/persistence-changes/releases/x.md', '@anotherharness/ah-x')).toEqual([])
    expect(findRenameResidue('snapshots/session/a/session.v4.jsonl', '@anotherharness/ah-x')).toEqual([])
  })
})

describe('findRenameResidue prose', () => {
  it('does not flag "another harness" used as ordinary English', () => {
    expect(findRenameResidue('packages/x/README.md', 'when a script or another harness needs to run agents')).toEqual([])
  })
})
