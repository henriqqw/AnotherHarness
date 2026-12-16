/** Command discovery and complete output preservation for the CLI reference. */

import { describe, expect, it } from 'vitest'
import { collectCliHelp, parseCliHelp } from './gen-cli-help.ts'

describe('CLI help discovery', () => {
  it('reads command rows while retaining wrapped descriptions and examples', () => {
    const help = 'Usage: squid\r\n\r\nCommands:\r\n  web [options]  Serve the browser\r\n                 with a wrapped description\r\n  plugin         Manage plugins\r\n\r\nExamples:\r\n  squid web\r\n'
    const result = parseCliHelp(help)
    expect(result.commands).toEqual(['web', 'plugin'])
    expect(result.output).toBe(help.replaceAll('\r\n', '\n'))
  })

  it('includes plugin, both profile forms, and their nested commands when launcher help has no command list', async () => {
    const visited: string[] = []
    const pages = await collectCliHelp(async (args) => {
      visited.push(args.join(' '))
      if (args.length === 0) return 'Usage: squid [--profile] <name>\n'
      if (args[0] === 'plugin') return 'Usage: squid plugin --profile <name> <args...>\n'
      const selected = args[0] === '--profile' ? args.slice(1) : args
      if (selected[1] === 'nested') return 'Usage: nested\n'
      return `Usage: ${selected[0]} [command]\n\nCommands:\n  nested  Run the nested command\n`
    }, ['web'])
    expect(visited).toEqual(['', 'plugin', 'web', 'web nested', '--profile web'])
    expect(pages.map(page => page.invocations)).toEqual([
      ['squid'], ['squid plugin'], ['squid web', 'squid --profile web'],
      ['squid web nested', 'squid --profile web nested'],
    ])
  })

  it('visits each command alias and lists a help command that repeats its parent once', async () => {
    const visited: string[] = []
    const parent = 'Usage: web [command]\n\nCommands:\n  serve|s [options]  Serve the UI\n  help [command]     display help for command\n'
    const pages = await collectCliHelp(async (args) => {
      visited.push(args.join(' '))
      if (args.length === 0) return 'Usage: squid\n'
      if (args[0] === 'plugin') return 'Usage: squid plugin\n'
      const selected = args[0] === '--profile' ? args.slice(1) : args
      return selected[1] === 'serve' || selected[1] === 's' ? 'Usage: web serve\n' : parent
    }, ['web'])
    expect(visited).toEqual(['', 'plugin', 'web', 'web serve', 'web s', 'web help', '--profile web'])
    expect(pages.map(page => page.invocations)).toEqual([
      ['squid'], ['squid plugin'], ['squid web', 'squid web help', 'squid --profile web', 'squid --profile web help'],
      ['squid web serve', 'squid web s', 'squid --profile web serve', 'squid --profile web s'],
    ])
  })

  it.each(['', ' \r\n\n'])('rejects blank help %j', (help) => {
    expect(() => parseCliHelp(help)).toThrow('CLI help returned empty output')
  })
})
