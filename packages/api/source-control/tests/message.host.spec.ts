/**
 * specs/workspace/0007 AC-8 at the Remote boundary, and the BFF half of AC-7:
 * a generated message's request carries the fixed instruction, a summary of
 * every staged path and the staged diff cut to `messageDiffMaxBytes`, saying
 * so when it was cut; it goes to the model the Session's last request used,
 * sends nothing when nothing is staged or no model is known, stops when the
 * caller aborts, and never stages or commits anything.
 */
import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@squidharness/cordis'
import LocalFileSystem from '@squidharness/squid-fs-local'
import type { SessionId } from '@squidharness/squid-session/types'
import { MESSAGE_INSTRUCTION } from '@squidharness/squid-source-control'
import LocalSubprocessRuntime from '@squidharness/squid-subprocess-local'
import SourceControl, { type Config, type ScmMessageChunk } from '../src/index.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  })
}

/** A repository with one commit, then `big.txt` (over 4096 bytes) and `small.txt` staged. */
async function staged(): Promise<string> {
  const repo = await realpath(await mkdtemp(join(tmpdir(), 'squid-api-scm-message-')))
  cleanups.push(() => rm(repo, { recursive: true, force: true }))
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'core.autocrlf', 'false')
  await writeFile(join(repo, 'small.txt'), 'old\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'base')
  await writeFile(join(repo, 'big.txt'), Array.from({ length: 400 }, (_, at) => `line number ${at}`).join('\n') + '\n')
  await writeFile(join(repo, 'small.txt'), 'new\n')
  git(repo, 'add', '.')
  return repo
}

/** One recorded model request: what the fake model runtime was asked. */
interface Asked {
  readonly provider: string
  readonly model: string
  readonly system: string
  readonly messages: ReadonlyArray<{ role: string; content: ReadonlyArray<{ type: string; text: string }> }>
  readonly signal: AbortSignal
}

/** What the fake model answers: text pieces, then a finish, or a wait for the abort. */
type Reply = readonly string[] | 'until-abort' | 'error'

async function boot(options: { reply?: Reply; header?: boolean; llm?: boolean } = {}) {
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  const asked: Asked[] = []
  if (options.llm !== false) {
    ctx.provide('llm', {
      async* stream(request: Asked) {
        asked.push(request)
        const reply = options.reply ?? ['Add big.txt', '\n\nAnd change small.txt.']
        if (reply === 'error') {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'x', message: 'provider down' } } }
          return
        }
        if (reply === 'until-abort') {
          yield { type: 'text-delta', index: 0, text: 'Partial' }
          if (!request.signal.aborted) {
            await new Promise<void>((resolve) => { request.signal.addEventListener('abort', () => { resolve() }, { once: true }) })
          }
          yield { type: 'finish', reason: { kind: 'aborted', failure: { code: 'aborted', message: 'aborted' } } }
          return
        }
        for (const text of reply) yield { type: 'text-delta', index: 0, text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    } as never)
  }
  ctx.provide('sessions', {
    get: () => ({ requestHeader: () => options.header === false ? undefined : { config: { provider: 'fixture', model: 'fixture-model' } } }),
  } as never)
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(LocalFileSystem)
  await ctx.plugin(SourceControl, { refreshDebounceMs: 10, messageDiffMaxBytes: 4096 } as Config)
  return { ctx, asked }
}

const scope = (workspaceRoot: string) => ({ sessionId: 's' as SessionId, workspaceRoot })

async function collect(stream: AsyncIterable<ScmMessageChunk>, onChunk?: (chunk: ScmMessageChunk) => void): Promise<ScmMessageChunk[]> {
  const chunks: ScmMessageChunk[] = []
  for await (const chunk of stream) {
    chunks.push(chunk)
    onChunk?.(chunk)
  }
  return chunks
}

describe('generated commit message over the Remote (AC-7, AC-8)', { timeout: 60_000 }, () => {
  it('reads the staged changes cut to messageDiffMaxBytes (AC-8)', async () => {
    const repo = await staged()
    const { ctx } = await boot()
    const input = await ctx.sourceControl.messageInput(scope(repo), new AbortController().signal)
    expect(input.files).toBe(2)
    expect(input.summary).toEqual(['A big.txt', 'M small.txt'])
    expect(input.truncated).toBe(true)
    expect(new TextEncoder().encode(input.diff).length).toBeLessThanOrEqual(4096)
    expect(input.diff.endsWith('\n')).toBe(true)
  })

  it('names the Session\'s model, or none before its first request', async () => {
    const repo = await staged()
    expect((await boot()).ctx.sourceControl.messageModel(scope(repo))).toEqual({ kind: 'ready', provider: 'fixture', model: 'fixture-model' })
    expect((await boot({ header: false })).ctx.sourceControl.messageModel(scope(repo))).toEqual({ kind: 'unavailable' })
    expect((await boot({ llm: false })).ctx.sourceControl.messageModel(scope(repo))).toEqual({ kind: 'unavailable' })
  })

  it('streams the message from the Session\'s model with the instruction and the cut diff, committing nothing (AC-8)', async () => {
    const repo = await staged()
    const before = git(repo, 'rev-parse', 'HEAD')
    const status = git(repo, 'status', '--porcelain')
    const { ctx, asked } = await boot()
    const chunks = await collect(ctx.sourceControl.generateMessage(scope(repo), new AbortController().signal))
    expect(chunks).toEqual([
      { kind: 'start', provider: 'fixture', model: 'fixture-model', truncated: true },
      { kind: 'text', text: 'Add big.txt' },
      { kind: 'text', text: '\n\nAnd change small.txt.' },
      { kind: 'done' },
    ])
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ provider: 'fixture', model: 'fixture-model', system: MESSAGE_INSTRUCTION })
    const text = asked[0]?.messages[0]?.content[0]?.text ?? ''
    expect(text).toContain('Staged files:\nA big.txt\nM small.txt\n')
    expect(text).toContain('The diff above was cut at 4096 bytes')
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(before)
    expect(git(repo, 'status', '--porcelain')).toBe(status)
  })

  it('sends nothing when nothing is staged or the Session has no model', async () => {
    const repo = await staged()
    git(repo, 'reset', '-q')
    const { ctx, asked } = await boot()
    expect(await collect(ctx.sourceControl.generateMessage(scope(repo), new AbortController().signal)))
      .toEqual([{ kind: 'failed', message: 'Nothing is staged.' }])
    const none = await boot({ header: false })
    const chunks = await collect(none.ctx.sourceControl.generateMessage(scope(repo), new AbortController().signal))
    expect(chunks.map(chunk => chunk.kind)).toEqual(['failed'])
    expect([...asked, ...none.asked]).toEqual([])
  })

  it('reports a model failure, and stops the model call when the caller aborts (AC-7)', async () => {
    const repo = await staged()
    const failing = await boot({ reply: 'error' })
    expect((await collect(failing.ctx.sourceControl.generateMessage(scope(repo), new AbortController().signal))).at(-1))
      .toEqual({ kind: 'failed', message: 'provider down' })
    const { ctx, asked } = await boot({ reply: 'until-abort' })
    const stop = new AbortController()
    const chunks = await collect(ctx.sourceControl.generateMessage(scope(repo), stop.signal), (chunk) => {
      if (chunk.kind === 'text') stop.abort()
    })
    expect(asked[0]?.signal.aborted).toBe(true)
    expect(chunks.map(chunk => chunk.kind)).toEqual(['start', 'text', 'failed'])
  })
})
