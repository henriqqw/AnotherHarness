/** Wording of refusals, refresh errors, and sizes, in both shipped languages. */
import { describe, expect, it } from 'vitest'
import { en, zh, type SkillsLocaleKey } from '../src/client/locales.ts'
import { failureText, refreshErrorText, sizeText, sourceLocation, unavailableText } from '../src/client/text.ts'
import { sid, translate } from './data.client.ts'

describe('failure wording', () => {
  it.each([
    [{ code: 'skill-catalog/invalid-source', message: 'x', details: { reason: 'transport-syntax' } }, en['source.transport-syntax']],
    [{ code: 'skill-catalog/invalid-bundle', message: 'x', details: { reasons: ['submodule'] } }, en['bundle.submodule']],
    [{ code: 'skill-catalog/name-taken', message: 'x', details: { name: 'zip', sourceId: 'team' } }, 'A skill named zip is already installed from team.'],
    [{ code: 'skill-catalog/changed-since-review', message: 'x' }, en['error.changed-since-review']],
    [{ code: 'skill-catalog/git-timeout', message: 'x' }, en['error.git-timeout']],
    [{ code: 'skill-catalog/source-not-found', message: 'Source "x" is not configured' }, 'Source "x" is not configured'],
  ])('words %o', (failure, text) => {
    expect(failureText(failure, translate)).toBe(text)
  })

  it.each([
    ['skill-catalog/git-unavailable', 'Git is missing', en['error.git-unavailable']],
    ['skill-catalog/git-timeout', 'slow', en['error.git-timeout']],
    ['skill-catalog/git-failed', 'git clone failed: fatal: not found', 'Git reported an error: git clone failed: fatal: not found'],
    ['skill-catalog/invalid-source', 'The folder /srv/x does not exist', en['error.source-unavailable']],
    ['skill-catalog/bundle-not-found', 'Source lists no skill', 'Source lists no skill'],
  ])('words a recorded %s refresh error', (code, message, text) => {
    expect(refreshErrorText({ code, message }, translate)).toBe(text)
  })

  it('words why a source lists nothing', () => {
    expect(unavailableText({ code: 'skill-catalog/refresh-required', message: 'x' }, translate)).toBe(en['error.refresh-required'])
    expect(unavailableText({ code: 'skill-catalog/invalid-source', message: 'x' }, translate)).toBe(en['error.source-unavailable'])
  })
})

describe('source and size wording', () => {
  it('names a folder by its path and a Git source by its URL and ref', () => {
    expect(sourceLocation({ id: sid('d'), kind: 'local', path: '/srv/skills' })).toBe('/srv/skills')
    expect(sourceLocation({ id: sid('g'), kind: 'git', url: 'https://example.com/a.git' })).toBe('https://example.com/a.git')
    expect(sourceLocation({ kind: 'git', url: 'https://example.com/a.git', ref: 'v2', commit: 'abc' })).toBe('https://example.com/a.git · v2')
  })

  it('counts one file or several', () => {
    expect(sizeText(1, 10, translate)).toBe('1 file · 10B')
    expect(sizeText(4, 3 * 1024 * 1024, translate)).toBe('4 files · 3.0MB')
  })
})

describe('bundles', () => {
  it('ship the same keys in English and Chinese, with the same placeholders', () => {
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
    for (const key of Object.keys(en) as SkillsLocaleKey[]) expect(placeholders(zh[key]), key).toEqual(placeholders(en[key]))
  })
})
