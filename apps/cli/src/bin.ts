#!/usr/bin/env node
/**
 * Command-line entry for squid.
 * @module @squidharness/squid/bin
 */

/* v8 ignore file -- built-bin acceptance exercises this self-executing dispatch. */

import { getSquidRuntimeVersion, loadLayeredEnv, StartupError } from '@squidharness/squid-app-boot'
import { LegacyDirectoryMigrationError, prepareSquidHome, resolveSquidHome } from '@squidharness/squid-home-paths'
import { parseSquidArgs } from './args.ts'
import { reportStartupFailure } from './startup-diagnostics.ts'
import type { RunProfileOptions } from './profile-boot.ts'

/** Installation-owned dependencies supplied by a packaged CLI launcher. */
export type RunCliOptions = Pick<RunProfileOptions, 'packageManager'> & {
  /** Permit plugin commands for Desktop's existing profile; reserved for its installed carrier. */
  manageDesktopProfile?: boolean
}

/**
 * Run the public squid command-line interface.
 * @param options - Package runtime and Desktop profile access supplied by the installation.
 * @returns a promise that settles when the selected command mode finishes.
 */
export async function runCli(options: RunCliOptions = {}): Promise<void> {
  const version = getSquidRuntimeVersion()
  const { manageDesktopProfile, ...profileOptions } = options
  const invocation = parseSquidArgs(process.argv.slice(2), version, manageDesktopProfile)
  // Version, help, and argument errors exit inside parseSquidArgs and never touch the harness home.
  try {
    for (const warning of prepareSquidHome().warnings) console.warn(warning)
  } catch (error) {
    if (!(error instanceof LegacyDirectoryMigrationError)) throw error
    console.error(`squid: ${error.message}`)
    process.exit(1)
  }

  switch (invocation.mode) {
    case 'profile': {
      const { runProfile } = await import('./profile-boot.ts')
      try {
        await runProfile({
          environment: loadLayeredEnv('squid'),
          profile: invocation.profile,
          fromDefaultProfile: invocation.fromDefaultProfile,
          patchFiles: invocation.patches,
          args: invocation.args,
          ...profileOptions,
        })
      } catch (error) {
        if (!(error instanceof StartupError)) throw error
        await reportStartupFailure(error, { home: resolveSquidHome(), version, profile: invocation.profile })
        process.exit(1)
      }
      break
    }
    case 'plugin': {
      const { runPlugin } = await import('./plugin.ts')
      process.exit(await runPlugin(invocation.profile, invocation.args, options.packageManager))
      break
    }
    case 'dump-config': {
      const { runDumpConfig } = await import('./dump-config.ts')
      runDumpConfig(
        invocation.profile,
        invocation.defaultOnly,
        invocation.patches,
        invocation.fromDefaultProfile,
      )
      break
    }
    case 'dump-config-schema': {
      const { runDumpConfigSchema } = await import('./dump-config-schema.ts')
      await runDumpConfigSchema(invocation.profile, invocation.patches, invocation.fromDefaultProfile)
      break
    }
    default:
      invocation satisfies never
      throw new Error(`squid: unhandled invocation mode ${JSON.stringify(invocation)}`)
  }
}

if (import.meta.main) {
  await runCli()
}
