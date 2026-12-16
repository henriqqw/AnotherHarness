/** The installed-skill ledger and the refresh records, in one storage domain. */
import { z } from 'zod'
import { isSkillName } from '@squidharness/squid-skill'
import { defineDomain, domainTable } from '@squidharness/squid-storage-domain'
import { treeHashOf } from './bundle.ts'
import { isBundlePath, isSourceId } from './source.ts'
import type { InstalledSkillView, SkillSourceId, SkillSourceRefresh } from './types.ts'

const instant = z.iso.datetime({ precision: 3 })
const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const commit = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/)
const sourceId = z.string().refine(isSourceId, { message: 'Expected a skill source id' })

const fileSchema = z.object({
  path: z.string().refine(isBundlePath, { message: 'Expected a normalized path inside the bundle' }),
  bytes: z.number().int().nonnegative(),
  sha256,
  executable: z.boolean(),
}).strict()

const originSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('git'), url: z.string().min(1), ref: z.string().min(1).exactOptional(), commit }).strict(),
  z.object({ kind: z.literal('local'), path: z.string().min(1) }).strict(),
])

/** One installed skill; its files must include SKILL.md, be unique, and match the tree hash. */
const installedSkillSchema = z.object({
  name: z.string().refine(isSkillName, { message: 'Expected a skill name' }),
  sourceId,
  origin: originSchema,
  treeHash: sha256,
  files: z.array(fileSchema).min(1),
  description: z.string().min(1),
  whenToUse: z.string().min(1).exactOptional(),
  invocation: z.object({ modelInvocable: z.boolean(), userInvocable: z.boolean() }).strict(),
  installedAt: instant,
  enabled: z.boolean(),
}).strict().refine(entry => entry.files.some(file => file.path === 'SKILL.md'), {
  message: 'Installed files must include SKILL.md',
}).refine(entry => new Set(entry.files.map(file => file.path)).size === entry.files.length, {
  message: 'Installed file paths must be unique',
}).refine(entry => treeHashOf(entry.files) === entry.treeHash, {
  message: 'The tree hash must match the installed files',
})

/**
 * Ledger value for one installed skill: the Remote view without its computed fields.
 * Zod leaves an absent optional key absent, so parsed values have exact optional properties.
 */
export type InstalledSkill = Omit<InstalledSkillView, 'sourceRemoved' | 'status' | 'modifiedPaths' | 'shadowedBy'>

/** The last successful refresh of a source and the failure of its latest attempt. */
const refreshRecordSchema = z.object({
  refreshedAt: instant.exactOptional(),
  commit: commit.exactOptional(),
  error: z.object({ code: z.string().min(1), message: z.string(), failedAt: instant }).strict().exactOptional(),
}).strict()

/** Stored refresh record. */
export type RefreshRecord = SkillSourceRefresh

/** Ledger domain; a malformed record rejects opening it. */
export const skillCatalogDomain = defineDomain({
  name: 'skill_catalog', version: 1,
  tables: {
    installed: domainTable<string, InstalledSkill>(installedSkillSchema),
    refreshes: domainTable<SkillSourceId, RefreshRecord>(refreshRecordSchema),
  },
})
