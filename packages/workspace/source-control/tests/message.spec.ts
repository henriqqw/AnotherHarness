/**
 * specs/workspace/0007 AC-8 (library half): a generated message's input is
 * one summary line per staged path and the staged diff cut to a byte budget
 * at a line boundary, read with no external diff program or textconv.
 */
import { realpath, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  cutToBytes, GIT_READ_ENV, MESSAGE_INSTRUCTION, messageInput, messagePrompt, STAGED_DIFF_ARGS, STAGED_SUMMARY_ARGS,
} from '../src/index.ts'
import { git, realRunner, scratchDir } from './support.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

describe('message input', { timeout: 60_000 }, () => {
  it('cuts at the last whole line within the budget and never splits a character', () => {
    expect(cutToBytes('ab\ncd\n', 100)).toEqual({ text: 'ab\ncd\n', truncated: false })
    expect(cutToBytes('ab\ncd\nef\n', 7)).toEqual({ text: 'ab\ncd\n', truncated: true })
    // 'é' is two bytes: a budget of 3 bytes ends inside it.
    expect(cutToBytes('aéé', 4)).toEqual({ text: 'aé', truncated: true })
  })

  it('summarizes each staged path and reports a cut diff, including the runner\'s own cut', () => {
    const input = messageInput('M\0a.ts\0R100\0old.ts\0new.ts\0', 'x\ny\nz\n', 4)
    expect(input).toEqual({ files: 2, summary: ['M a.ts', 'R old.ts -> new.ts'], diff: 'x\ny\n', truncated: true })
    expect(messageInput('', '', 4, true)).toEqual({ files: 0, summary: [], diff: '', truncated: true })
  })

  it('asks for the message alone and says when the diff was cut (AC-8)', () => {
    expect(MESSAGE_INSTRUCTION).toContain('imperative')
    const cut = messagePrompt(messageInput('M\0a.ts\0', 'x\ny\nz\n', 4), 4)
    expect(cut).toBe('Staged files:\nM a.ts\n\nStaged diff:\nx\ny\n\n\nThe diff above was cut at 4 bytes; the summary lists every staged file.')
    expect(messagePrompt(messageInput('A\0b.ts\0', '+b\n', 100), 100)).not.toContain('cut at')
  })

  it('reads the staged changes of a real repository, renames included, and never the unstaged ones', async () => {
    const repo = await realpath(await scratchDir('squid-scm-message-', cleanups))
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'core.autocrlf', 'false')
    // A repository-chosen external diff program must not run.
    git(repo, 'config', 'diff.external', 'false-program-that-does-not-exist')
    await writeFile(join(repo, 'a.txt'), Array.from({ length: 12 }, (_, at) => `line ${at}`).join('\n') + '\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'init')
    await rename(join(repo, 'a.txt'), join(repo, 'b.txt'))
    await writeFile(join(repo, 'c.txt'), 'new\n')
    git(repo, 'add', '-A')
    await writeFile(join(repo, 'c.txt'), 'unstaged edit\n')
    const runner = realRunner()
    const run = (args: readonly string[]) => runner.run(args, { cwd: repo, env: GIT_READ_ENV, signal: new AbortController().signal })
    const summary = await run(STAGED_SUMMARY_ARGS)
    const diff = await run(STAGED_DIFF_ARGS)
    expect(diff.exitCode).toBe(0)
    const input = messageInput(summary.stdout, diff.stdout, 65536)
    expect(input.summary).toEqual(['R a.txt -> b.txt', 'A c.txt'])
    expect(input.diff).toContain('+new')
    expect(input.diff).not.toContain('unstaged edit')
    expect(input.truncated).toBe(false)
  })
})
