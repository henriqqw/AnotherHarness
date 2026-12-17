/**
 * Parser for `git status --porcelain=v2 -z --branch --show-stash`, following
 * the format in the `git-status` manual: `#` header lines, then ordinary (`1`),
 * renamed or copied (`2`, whose source path is the next NUL-terminated field),
 * unmerged (`u`), untracked (`?`) and ignored (`!`) records. Paths are relative
 * to the repository root. Unknown headers are ignored, as the manual asks.
 */
import type { ScmConflict, ScmEntry, ScmGroups, ScmHead, ScmStatus } from './types.ts'

/** One status record before grouping. */
export interface StatusRecord {
  readonly kind: 'ordinary' | 'renamed' | 'unmerged' | 'untracked'
  /** Staged and unstaged letters, `.` for unchanged; `??` for untracked. */
  readonly xy: string
  readonly path: string
  /** Source path of a renamed or copied record. */
  readonly origPath?: string
  readonly submodule: boolean
}

/** One parsed status output. */
export interface ParsedStatus {
  readonly head: ScmHead
  readonly stashCount: number
  /** Records in Git's order, at most the limit. */
  readonly records: readonly StatusRecord[]
  /** True when Git reported more records than the limit. */
  readonly truncated: boolean
}

/** Space-separated fields before the path, counting the record type. */
const FIELDS_BEFORE_PATH = { 1: 8, 2: 9, u: 10 } as const

const LETTERS: Readonly<Record<string, ScmStatus>> = {
  M: 'modified', T: 'type-changed', A: 'added', D: 'deleted', R: 'renamed', C: 'copied',
}

const CONFLICTS: ReadonlySet<string> = new Set<ScmConflict>(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

function isConflict(code: string): code is ScmConflict {
  return CONFLICTS.has(code)
}

/**
 * Split a record into its leading fields and the path, which may contain spaces.
 * @param record - one NUL-terminated record.
 * @param count - number of space-separated fields before the path.
 * @returns the fields and the path.
 * @throws Error when the record has fewer fields.
 */
function fieldsAndPath(record: string, count: number): { fields: string[]; path: string } {
  const fields: string[] = []
  let rest = record
  for (let index = 0; index < count; index += 1) {
    const space = rest.indexOf(' ')
    if (space < 0) throw new Error(`git status record has fewer than ${count + 1} fields: ${record}`)
    fields.push(rest.slice(0, space))
    rest = rest.slice(space + 1)
  }
  return { fields, path: rest }
}

/** Branch header values, read before the head is decided. */
interface BranchHeaders {
  oid?: string
  head?: string
  upstream?: string
  ab?: { ahead: number; behind: number }
}

/**
 * Apply one `#` header line.
 * @param line - the line without its leading `# `.
 * @param branch - branch headers read so far.
 * @returns the stash count when the line is the stash header.
 */
function readHeader(line: string, branch: BranchHeaders): number | undefined {
  const space = line.indexOf(' ')
  const name = line.slice(0, space)
  const value = line.slice(space + 1)
  switch (name) {
    case 'branch.oid': branch.oid = value; return undefined
    case 'branch.head': branch.head = value; return undefined
    case 'branch.upstream': branch.upstream = value; return undefined
    case 'branch.ab': {
      const match = /^\+(\d+) -(\d+)$/.exec(value)
      if (match !== null) branch.ab = { ahead: Number(match[1]), behind: Number(match[2]) }
      return undefined
    }
    case 'stash': return Number(value)
    default: return undefined
  }
}

/**
 * Decide the head from the branch headers.
 * @param branch - the branch headers.
 * @returns the head.
 * @throws Error when Git printed no branch headers.
 */
function headOf(branch: BranchHeaders): ScmHead {
  const { oid, head } = branch
  if (oid === undefined || head === undefined) throw new Error('git status printed no branch headers')
  if (head === '(detached)') return { kind: 'detached', commit: oid.slice(0, 7) }
  if (oid === '(initial)') return { kind: 'unborn', name: head }
  return {
    kind: 'branch',
    name: head,
    ...branch.upstream === undefined ? {} : { upstream: branch.upstream },
    ...branch.ab ?? {},
  }
}

/**
 * Parse one status output.
 * @param stdout - NUL-terminated output of `git status --porcelain=v2 -z --branch [--show-stash]`.
 * @param limit - most records to keep.
 * @returns the head, stash count, records and truncation.
 * @throws Error on a record type or layout the format does not define.
 */
export function parseStatusV2(stdout: string, limit: number): ParsedStatus {
  const fields = stdout.split('\0')
  const branch: BranchHeaders = {}
  const records: StatusRecord[] = []
  let total = 0
  let stashCount = 0
  const keep = (record: StatusRecord): void => {
    total += 1
    if (records.length < limit) records.push(record)
  }
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index]
    if (field === undefined || field === '') continue
    const type = field[0]
    if (type === '#') {
      stashCount = readHeader(field.slice(2), branch) ?? stashCount
    } else if (type === '1' || type === '2' || type === 'u') {
      const { fields: parts, path } = fieldsAndPath(field, FIELDS_BEFORE_PATH[type])
      const [, xy = '', sub = ''] = parts
      const submodule = sub.startsWith('S')
      if (type === '2') {
        index += 1
        const origPath = fields[index]
        if (origPath === undefined || origPath === '') throw new Error(`git status rename record has no source path: ${field}`)
        keep({ kind: 'renamed', xy, path, origPath, submodule })
      } else {
        keep({ kind: type === 'u' ? 'unmerged' : 'ordinary', xy, path, submodule })
      }
    } else if (type === '?') {
      keep({ kind: 'untracked', xy: '??', path: field.slice(2), submodule: false })
    } else if (type !== '!') {
      throw new Error(`git status printed an unknown record: ${field}`)
    }
  }
  return { head: headOf(branch), stashCount, records, truncated: total > limit }
}

/**
 * Build one entry from a status letter.
 * @param record - the record.
 * @param letter - its staged or unstaged letter.
 * @returns the entry.
 * @throws Error on a letter the format does not define.
 */
function entryOf(record: StatusRecord, letter: string): ScmEntry {
  const status = LETTERS[letter]
  if (status === undefined) throw new Error(`git status printed an unknown change letter "${letter}" for ${record.path}`)
  return {
    path: record.path,
    status,
    ...(status === 'renamed' || status === 'copied') && record.origPath !== undefined ? { origPath: record.origPath } : {},
    ...record.submodule ? { submodule: true as const } : {},
  }
}

/**
 * Group records as VS Code's Source Control view does.
 * @param records - parsed records in Git's order.
 * @returns Merge Changes, Staged Changes and Changes entries, each in Git's order.
 * @throws Error on an unmerged code or change letter the format does not define.
 */
export function groupRecords(records: readonly StatusRecord[]): ScmGroups {
  const merge: ScmEntry[] = []
  const index: ScmEntry[] = []
  const workingTree: ScmEntry[] = []
  for (const record of records) {
    if (record.kind === 'unmerged') {
      const { xy } = record
      if (!isConflict(xy)) throw new Error(`git status printed an unknown conflict "${xy}" for ${record.path}`)
      merge.push({ path: record.path, status: 'conflicted', conflict: xy, ...record.submodule ? { submodule: true as const } : {} })
    } else if (record.kind === 'untracked') {
      workingTree.push({ path: record.path, status: 'untracked' })
    } else {
      const staged = record.xy.charAt(0)
      const unstaged = record.xy.charAt(1)
      if (staged !== '.') index.push(entryOf(record, staged))
      if (unstaged !== '.') workingTree.push(entryOf(record, unstaged))
    }
  }
  return { merge, index, workingTree }
}
