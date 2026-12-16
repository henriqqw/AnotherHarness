/** Replace a managed directory by renaming a fully written staging directory over it. */
import { rename, rm } from 'node:fs/promises'

/**
 * Move the previous directory aside, rename staging into place, and run the commit
 * step (a ledger or refresh-record write). When the rename or the commit fails, the
 * new directory is deleted and the previous one restored, so the managed path holds
 * either the old copy or the new one. Staging must be on the same file system.
 * @param staging - fully written new directory.
 * @param target - managed directory to replace; it may not exist.
 * @param aside - unused path on the same file system for the previous directory.
 * @param commit - step that makes the new directory authoritative.
 * @returns after the commit and the deletion of the previous directory.
 */
export async function publishDirectory(staging: string, target: string, aside: string, commit: () => Promise<unknown>): Promise<void> {
  const moved = await rename(target, aside).then(() => true, () => false)
  let published = false
  try {
    await rename(staging, target)
    published = true
    await commit()
  } catch (error: unknown) {
    if (published) await rm(target, { recursive: true, force: true })
    if (moved) await rename(aside, target)
    throw error
  }
  await rm(aside, { recursive: true, force: true })
}
