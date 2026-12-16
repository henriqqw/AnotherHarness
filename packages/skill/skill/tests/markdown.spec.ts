import { describe, expect, it } from 'vitest'
import { isSkillName, parseSkillMarkdown } from '@squidharness/squid-skill'

function skill(frontmatter: string, body = 'Body text.\n'): string {
  return `---\n${frontmatter}\n---\n${body}`
}

describe('parseSkillMarkdown', () => {
  it('accepts the shared grammar with optional fields and trims the body', () => {
    const parsed = parseSkillMarkdown(skill([
      'name: review-pr',
      'description: Review a pull request.',
      'whenToUse: When a PR link is pasted.',
      'metadata:',
      '  owner: docs',
      'disable-model-invocation: "yes"',
      'user-invocable: 0',
    ].join('\n'), '\n  Read the diff.  \n'))

    expect(parsed).toEqual({
      ok: true,
      skill: {
        name: 'review-pr',
        description: 'Review a pull request.',
        whenToUse: 'When a PR link is pasted.',
        invocation: { modelInvocable: false, userInvocable: false },
        metadata: { owner: 'docs' },
        content: 'Read the diff.',
      },
    })
  })

  it('reads CRLF files and a closing line at the end of the text', () => {
    expect(parseSkillMarkdown('---\r\nname: crlf\r\ndescription: Windows lines.\r\n---')).toEqual({
      ok: true,
      skill: {
        name: 'crlf',
        description: 'Windows lines.',
        invocation: { modelInvocable: true, userInvocable: true },
        content: '',
      },
    })
  })

  it.each([
    ['true', true], ['on', true], ['1', true], [1, true], [true, true],
    ['false', false], ['off', false], ['0', false], [0, false], [false, false], ['NO', false],
  ])('reads %j as an invocation boolean', (value, expected) => {
    const parsed = parseSkillMarkdown(skill(`name: flags\ndescription: Flags.\nuser-invocable: ${JSON.stringify(value)}`))
    expect(parsed.ok && parsed.skill.invocation.userInvocable).toBe(expected)
  })

  it('ignores a metadata field that is not a mapping', () => {
    const parsed = parseSkillMarkdown(skill('name: plain\ndescription: Plain.\nmetadata: [1, 2]'))
    expect(parsed.ok && 'metadata' in parsed.skill).toBe(false)
  })

  it.each([
    ['a single line', 'name: x'],
    ['a first line other than ---', 'title\n---\nname: x\n---\n'],
    ['an unterminated block', '---\nname: x\ndescription: y\n'],
    ['a scalar block', '---\njust text\n---\nbody'],
  ])('reports missing frontmatter for %s', (_case, raw) => {
    expect(parseSkillMarkdown(raw)).toEqual({ ok: false, reason: 'frontmatter-missing', message: 'missing YAML frontmatter' })
  })

  it('reports YAML syntax errors as invalid frontmatter', () => {
    const parsed = parseSkillMarkdown(skill('name: [unclosed'))
    expect(parsed).toMatchObject({ ok: false, reason: 'frontmatter-invalid' })
    expect(!parsed.ok && parsed.message).toMatch(/^invalid YAML frontmatter: /)
  })

  it.each([
    ['no description', 'name: x'],
    ['an empty name', 'name: ""\ndescription: d'],
  ])('requires name and description (%s)', (_case, frontmatter) => {
    expect(parseSkillMarkdown(skill(frontmatter))).toEqual({
      ok: false, reason: 'frontmatter-invalid', message: 'frontmatter requires name and description',
    })
  })

  it('rejects a name outside the public grammar', () => {
    expect(parseSkillMarkdown(skill('name: Bad_Name\ndescription: d'))).toEqual({
      ok: false, reason: 'name-invalid', message: 'invalid skill name "Bad_Name"',
    })
    expect(isSkillName('Bad_Name')).toBe(false)
  })

  it.each([
    ['disableModelInvocation: true', 'frontmatter field "disableModelInvocation" is unsupported; use "disable-model-invocation"'],
    ['modelInvocable: false', 'frontmatter field "modelInvocable" is unsupported; use "disable-model-invocation"'],
    ['userInvocable: false', 'frontmatter field "userInvocable" is unsupported; use "user-invocable"'],
    ['user-invocable: maybe', 'frontmatter field "user-invocable" must be a boolean'],
    ['user-invocable: 2', 'frontmatter field "user-invocable" must be a boolean'],
  ])('rejects invalid invocation frontmatter (%s)', (field, detail) => {
    const parsed = parseSkillMarkdown(skill(`name: x\ndescription: d\n${field}`))
    expect(parsed).toMatchObject({ ok: false, reason: 'frontmatter-invalid' })
    expect(!parsed.ok && parsed.message).toContain(detail)
  })
})
