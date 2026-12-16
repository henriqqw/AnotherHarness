/**
 * The bundled `github` skill: how the agent commits, pushes, and works with
 * pull requests and issues through the GitHub CLI the connector signed in.
 */

import { BUNDLED_SKILL_RANK, type SkillCandidate, type SkillDefinition, type SkillProvider } from '@squidharness/squid-skill'

/** Provider name in the skill registry. */
export const GITHUB_SKILL_PROVIDER = 'github-connector'

/** Name the model loads the skill by. */
export const GITHUB_SKILL_NAME = 'github'

/** Catalog description the model routes on. */
export const GITHUB_SKILL_DESCRIPTION = 'Commit, push, create branches and pull requests, and read issues on GitHub through the signed-in GitHub CLI (gh).'

/** Instruction body the `skill` tool returns. */
export const GITHUB_SKILL_CONTENT = [
  '# GitHub',
  '',
  'The user connected GitHub, so `gh` is signed in to github.com and `git` authenticates HTTPS pushes through it.',
  '',
  '1. Check the connection first: `gh auth status --hostname github.com`. If it reports no signed-in account, stop and ask the user to open Settings → Connectors → GitHub and choose Connect. Never ask for a token in the conversation and never run `gh auth login` or `gh auth logout` yourself.',
  '2. Inspect before changing anything: `git status`, `git diff`, `git log --oneline -10`, `git remote -v`.',
  '3. Commit only what the user asked for: `git add <paths>`, then `git commit -m "<message>"`. Never commit secrets, `.env` files, or credentials.',
  '4. Work on a branch: `git switch -c <branch>`, then publish it with `git push -u origin <branch>`. Never force-push unless the user asks; then use `git push --force-with-lease`.',
  '5. Pull requests: `gh pr create --fill` (or `--title` and `--body`), `gh pr view`, `gh pr checks`, `gh pr list`, `gh pr merge` only when the user asks.',
  '6. Issues: `gh issue view <number>`, `gh issue list`, `gh issue create --title <title> --body <body>`.',
  '7. Anything else GitHub offers: `gh api <endpoint>`.',
  '',
  'Report the URL `gh` prints for every pull request or issue you create.',
].join('\n')

const CANDIDATE: SkillCandidate = {
  name: GITHUB_SKILL_NAME,
  description: GITHUB_SKILL_DESCRIPTION,
  invocation: { modelInvocable: true, userInvocable: true },
  provider: GITHUB_SKILL_PROVIDER,
  source: 'bundled',
  rank: BUNDLED_SKILL_RANK,
  locator: GITHUB_SKILL_NAME,
}

/**
 * Create the provider that offers the skill while the connector has seen a signed-in account.
 * @param offered - reads whether the skill is offered now; a local read with no network access.
 * @returns the skill provider.
 */
export function githubSkillProvider(offered: () => Promise<boolean>): SkillProvider {
  return {
    name: GITHUB_SKILL_PROVIDER,
    list: async () => (await offered() ? [CANDIDATE] : []),
    get: (candidate) => {
      const { rank: _rank, locator: _locator, ...summary } = candidate
      const definition: SkillDefinition = { ...summary, content: GITHUB_SKILL_CONTENT }
      return Promise.resolve(definition)
    },
  }
}
