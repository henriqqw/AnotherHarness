/**
 * The real host operations behind root discovery: Node's filesystem, the
 * shared no-shell command runner, and the Windows-only koffi reads.
 * @module @squidharness/squid-host-directory-picker-browse/discovery-deps
 */

import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { runNativeCommand } from '@squidharness/squid-native-command'
import type { DiscoveryDeps, DiscoveryEntry } from './places.ts'
import { windowsDrives, windowsKnownFolder } from './win32-places.ts'

/**
 * Read a text file.
 * @param path - absolute path.
 * @returns the text, or null when the file cannot be read.
 */
export async function readTextOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    // Absent or unreadable: discovery treats the fact as unknown.
    return null
  }
}

/**
 * List a directory's children with their dirent kinds.
 * @param path - absolute path.
 * @returns the children, empty when the directory cannot be listed.
 */
export async function readDirOrEmpty(path: string): Promise<DiscoveryEntry[]> {
  try {
    const entries = await readdir(path, { withFileTypes: true })
    return entries.map(entry => ({ name: entry.name, isDirectory: entry.isDirectory(), isSymbolicLink: entry.isSymbolicLink() }))
  } catch {
    // Absent or unreadable: no volumes there.
    return []
  }
}

/**
 * Whether a path is a directory.
 * @param path - absolute path.
 * @returns true for a directory; rejects for a missing or not-ready path.
 */
export async function isDirectoryPath(path: string): Promise<boolean> {
  return (await stat(path)).isDirectory()
}

/**
 * The process's discovery operations.
 * @returns operations over the real host.
 */
export function hostDiscoveryDeps(): DiscoveryDeps {
  return {
    platform: process.platform,
    env: process.env,
    home: homedir(),
    readText: readTextOrNull,
    readDir: readDirOrEmpty,
    isDirectory: isDirectoryPath,
    run: async (command, args, signal) => (await runNativeCommand(command, args, signal, 'hidden')).stdout,
    windowsDrives,
    windowsKnownFolder,
  }
}
