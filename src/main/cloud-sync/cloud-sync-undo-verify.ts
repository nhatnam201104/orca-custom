import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { SnapshotEntry } from '../../shared/cloud-sync/cloud-sync-types'
import { sha256Hex } from './cloud-sync-crypto'
import { errorCode, readRegularFile } from './cloud-sync-fsutil'

async function lexists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') {
      return false
    }
    throw error
  }
}

/** rel_paths whose post-undo state does not match the snapshot (bytes restored / file absent). */
export async function verifyUndo(
  root: string,
  entries: readonly SnapshotEntry[]
): Promise<string[]> {
  const failures: string[] = []
  for (const entry of entries) {
    const path = join(root, ...entry.rel_path.split('/'))
    if (entry.existed) {
      const loaded = await readRegularFile(path)
      if (loaded === null || sha256Hex(loaded.data) !== entry.sha256) {
        failures.push(entry.rel_path)
      }
    } else if (await lexists(path)) {
      failures.push(entry.rel_path)
    }
  }
  return failures
}
