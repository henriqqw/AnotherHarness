/**
 * The connector booted through a real cordis.yml composition with the skill
 * registry, the GitHub CLI being the one scripted external dependency
 * (specs/client/0015 AC-8).
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { Context } from '@squidharness/cordis'
import Loader from '@squidharness/cordis-plugin-loader'
import Include from '@squidharness/cordis-plugin-include'
import SkillRegistry from '@squidharness/squid-skill'
import GitHubConnector from '../src/index.ts'
import { FakeGh, GOOD_TOKEN } from './fake-gh.ts'

describe('github connector composition', () => {
  it('AC-8: a signed-in connection reaches the agent catalog as the github skill and leaves with sign-out', async () => {
    const root = await mkdtemp(join(tmpdir(), 'squid-github-composition-'))
    const ctx = new Context()
    try {
      const gh = new FakeGh()
      const stateFile = join(root, 'squid-home', 'github-connector.json')
      const configPath = join(root, 'cordis.yml')
      await writeFile(configPath, [
        "- name: 'cordis:fake-subprocess'",
        "- name: 'cordis:skill'",
        "- name: 'cordis:github-connector'",
        '  config:',
        `    stateFile: ${JSON.stringify(stateFile)}`,
        '',
      ].join('\n'))
      ctx.baseUrl = pathToFileURL(root).href + '/'
      await ctx.plugin(Loader)
      ctx.loader.builtins.include = Include
      // The rows name Loader builtins, so the composition runs the real Loader,
      // include, and config resolution without resolving packages from disk.
      ctx.loader.builtins['fake-subprocess'] = { name: 'fake-subprocess', apply: (scope: Context) => { gh.install(scope) } }
      ctx.loader.builtins.skill = SkillRegistry
      ctx.loader.builtins['github-connector'] = GitHubConnector
      await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
      await ctx.loader.await()

      expect(await ctx.skills.list()).toEqual([])
      await ctx.githubConnector.connectWithToken(GOOD_TOKEN, new AbortController().signal)
      const [skill] = await ctx.skills.list()
      expect(skill).toMatchObject({ name: 'github', source: 'bundled', provider: 'github-connector' })
      expect(skill?.description).toBe('Commit, push, create branches and pull requests, and read issues on GitHub through the signed-in GitHub CLI (gh).')
      await ctx.githubConnector.disconnect(new AbortController().signal)
      expect(await ctx.skills.list()).toEqual([])
    } finally {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })
})
