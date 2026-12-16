/**
 * The SKILL.md grammar shared by every provider that reads skill files, so
 * each provider accepts and rejects exactly the same texts: a first line of
 * `---`, a YAML mapping, a closing `---` line, then the Markdown body.
 */
import { parse as parseYaml } from 'yaml'
import type { SkillInvocationPolicy } from './index.ts'
import { isSkillName } from './name.ts'

/** Why a SKILL.md text was rejected. */
export type SkillMarkdownRejection = 'frontmatter-missing' | 'frontmatter-invalid' | 'name-invalid'

/** Metadata and body parsed from one accepted SKILL.md text. */
export interface ParsedSkillMarkdown {
  /** Kebab-case `name` field. */
  readonly name: string
  /** Non-empty `description` field. */
  readonly description: string
  /** Non-empty `whenToUse` field, when present. */
  readonly whenToUse?: string
  /** Invocation controls from `disable-model-invocation` and `user-invocable`. */
  readonly invocation: SkillInvocationPolicy
  /** The `metadata` mapping, when it is a mapping. */
  readonly metadata?: Readonly<Record<string, unknown>>
  /** Markdown body after the closing frontmatter line, trimmed. */
  readonly content: string
}

/** Outcome of parsing one SKILL.md text; a rejection carries the reason and a diagnostic. */
export type SkillMarkdownParse =
  | { readonly ok: true; readonly skill: ParsedSkillMarkdown }
  | { readonly ok: false; readonly reason: SkillMarkdownRejection; readonly message: string }

/**
 * Parse one SKILL.md text. The frontmatter requires non-empty `name` and
 * `description` strings and a name in the public grammar; the invocation flags
 * accept YAML booleans, `0`/`1`, and the strings true/false, yes/no, on/off,
 * and reject the legacy camelCase keys.
 * @param raw - complete file text.
 * @returns the parsed skill, or the rejection reason with a diagnostic such as `missing YAML frontmatter`.
 */
export function parseSkillMarkdown(raw: string): SkillMarkdownParse {
  let parsed
  try {
    parsed = parseFrontmatter(raw)
  } catch (error) {
    return { ok: false, reason: 'frontmatter-invalid', message: `invalid YAML frontmatter: ${String(error)}` }
  }
  if (parsed === undefined) return { ok: false, reason: 'frontmatter-missing', message: 'missing YAML frontmatter' }
  const name = stringField(parsed.data, 'name')
  const description = stringField(parsed.data, 'description')
  if (name === undefined || description === undefined) {
    return { ok: false, reason: 'frontmatter-invalid', message: 'frontmatter requires name and description' }
  }
  if (!isSkillName(name)) return { ok: false, reason: 'name-invalid', message: `invalid skill name "${name}"` }
  let invocation
  try {
    invocation = parseInvocationPolicy(parsed.data)
  } catch (error) {
    return { ok: false, reason: 'frontmatter-invalid', message: `invalid invocation frontmatter: ${String(error)}` }
  }
  const whenToUse = stringField(parsed.data, 'whenToUse')
  const metadata = parsed.data.metadata
  return {
    ok: true,
    skill: {
      name,
      description,
      ...whenToUse === undefined ? {} : { whenToUse },
      invocation,
      ...typeof metadata === 'object' && metadata !== null && !Array.isArray(metadata)
        ? { metadata: metadata as Record<string, unknown> }
        : {},
      content: parsed.body.trim(),
    },
  }
}

function parseFrontmatter(raw: string): { data: Record<string, unknown>; body: string } | undefined {
  const firstLineEnd = raw.indexOf('\n')
  if (firstLineEnd < 0) return undefined
  const firstLine = raw.slice(0, firstLineEnd).replace(/\r$/, '')
  if (firstLine !== '---') return undefined
  const start = firstLineEnd + 1
  const closing = findClosingFrontmatter(raw, start)
  if (closing === undefined) return undefined
  const yaml = raw.slice(start, closing.start)
  const parsed: unknown = parseYaml(yaml)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  return { data: parsed as Record<string, unknown>, body: raw.slice(closing.bodyStart) }
}

function findClosingFrontmatter(raw: string, start: number): { start: number; bodyStart: number } | undefined {
  let lineStart = start
  while (true) {
    const nextNewline = raw.indexOf('\n', lineStart)
    const lineEnd = nextNewline < 0 ? raw.length : nextNewline
    const line = raw.slice(lineStart, lineEnd).replace(/\r$/, '')
    if (line === '---') {
      return { start: lineStart, bodyStart: nextNewline < 0 ? raw.length : nextNewline + 1 }
    }
    if (nextNewline < 0) return undefined
    lineStart = nextNewline + 1
  }
}

function stringField(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function parseInvocationPolicy(data: Record<string, unknown>): SkillInvocationPolicy {
  rejectLegacyInvocationKey(data, 'disableModelInvocation', 'disable-model-invocation')
  rejectLegacyInvocationKey(data, 'modelInvocable', 'disable-model-invocation')
  rejectLegacyInvocationKey(data, 'userInvocable', 'user-invocable')
  const disableModelInvocation = frontmatterBoolean(data, 'disable-model-invocation')
  const userInvocable = frontmatterBoolean(data, 'user-invocable')
  return {
    modelInvocable: disableModelInvocation !== true,
    userInvocable: userInvocable !== false,
  }
}

function rejectLegacyInvocationKey(data: Record<string, unknown>, legacy: string, canonical: string): void {
  if (Object.hasOwn(data, legacy)) {
    throw new Error(`frontmatter field "${legacy}" is unsupported; use "${canonical}"`)
  }
}

function frontmatterBoolean(data: Record<string, unknown>, key: string): boolean | undefined {
  if (!Object.hasOwn(data, key)) return undefined
  const value = data[key]
  if (typeof value === 'boolean') return value
  if (value === 1 || value === '1') return true
  if (value === 0 || value === '0') return false
  if (typeof value === 'string') {
    switch (value.toLowerCase()) {
      case 'true':
      case 'yes':
      case 'on':
        return true
      case 'false':
      case 'no':
      case 'off':
        return false
    }
  }
  throw new TypeError(`frontmatter field "${key}" must be a boolean`)
}
