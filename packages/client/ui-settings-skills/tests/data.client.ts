/** Remote values and the English translator shared by the Skills section's specs. */
import type {
  InstalledSkillView, SkillBundleView, SkillFileView, SkillReview, SkillSourceId, SkillSourceView,
} from '@squidharness/squid-api-remotes/client'
import { en, type SkillsLocaleKey } from '../src/client/locales.ts'

/** @param id - plain source id. @returns the branded id. */
export const sid = (id: string): SkillSourceId => id as SkillSourceId

/** The English bundle with `{name}` interpolation, as the locale runtime renders it. */
export function translate(key: SkillsLocaleKey, params: Record<string, unknown> = {}): string {
  return en[key].replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]))
}

/** A Git source that has never been refreshed. */
export function sourceView(id: string, partial: Partial<SkillSourceView> = {}): SkillSourceView {
  return { source: { id: sid(id), kind: 'git', url: `https://example.com/${id}.git` }, refresh: {}, bundles: [], invalid: [], ...partial }
}

/** A valid bundle no installed skill shares a name with. */
export function bundle(name: string, partial: Partial<SkillBundleView> = {}): SkillBundleView {
  return { name, description: `${name} description`, path: name, files: 2, bytes: 2048, treeHash: `tree-${name}`, state: 'absent', ...partial }
}

/** An enabled skill installed from the `team` Git source. */
export function installedSkill(name: string, partial: Partial<InstalledSkillView> = {}): InstalledSkillView {
  return {
    name, sourceId: sid('team'), sourceRemoved: false,
    origin: { kind: 'git', url: 'https://example.com/team.git', commit: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0' },
    treeHash: `tree-${name}`,
    files: [
      { path: 'SKILL.md', bytes: 120, sha256: 'b'.repeat(64), executable: false },
      { path: 'scripts/run.sh', bytes: 3000, sha256: 'c'.repeat(64), executable: true },
    ],
    description: `${name} description`, invocation: { modelInvocable: true, userInvocable: true },
    installedAt: '2026-12-01T10:00:00.000Z', enabled: true, status: 'ok', ...partial,
  }
}

/** A review of `pdf-tools` from `team` with a script and a binary file. */
export function reviewOf(partial: Partial<SkillReview> = {}): SkillReview {
  return {
    sourceId: sid('team'), name: 'pdf-tools', commit: 'c0ffee1234567890c0ffee1234567890c0ffee12', treeHash: 'tree-pdf-tools',
    files: [
      { path: 'SKILL.md', bytes: 300, sha256: 'a'.repeat(64), executable: false, script: false, binary: false },
      { path: 'assets/logo.png', bytes: 2_000_000, sha256: 'd'.repeat(64), executable: false, script: false, binary: true },
      { path: 'scripts/fill.py', bytes: 1500, sha256: 'e'.repeat(64), executable: false, script: true, binary: false },
    ],
    ...partial,
  }
}

/** SKILL.md text holding markup that must stay literal. */
export const SKILL_TEXT = '---\nname: pdf-tools\ndescription: Fill PDF forms\n---\n# Fill forms\n<b>bold</b> and [a link](https://example.com)\n'

/** SKILL.md as the Host's file view returns it. */
export function skillFile(partial: Partial<SkillFileView> = {}): SkillFileView {
  return { path: 'SKILL.md', bytes: 300, sha256: 'a'.repeat(64), binary: false, text: SKILL_TEXT, ...partial }
}
