// Pre-apply snapshots and verified undo, on-disk compatible with Python `orca_sync.backups`.
import { lstat, mkdir, readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import {
  BACKUPS_DIR,
  PRIVATE_DIR_MODE,
  SNAPSHOT_FILES_DIR,
  SNAPSHOT_MANIFEST_FILE
} from '../../shared/cloud-sync/cloud-sync-constants'
import {
  isPlainObject,
  pythonJsonDumps,
  pythonRepr
} from '../../shared/cloud-sync/cloud-sync-python-json'
import { utcNowIso } from '../../shared/cloud-sync/cloud-sync-time'
import {
  UndoError,
  type PathParts,
  type SnapshotEntry,
  type SnapshotManifest,
  type SnapshotSummary,
  type UndoResult
} from '../../shared/cloud-sync/cloud-sync-types'
import { sha256Hex } from './cloud-sync-crypto'
import {
  atomicWrite,
  ensureDirs,
  errorCode,
  readRegularFile,
  regularFileOrNone
} from './cloud-sync-fsutil'
import { verifyUndo } from './cloud-sync-undo-verify'

const rel = (parts: PathParts): string => parts.join('/')

export function safeParts(relPath: unknown): string[] {
  const invalid = (): UndoError =>
    new UndoError(`invalid path in snapshot manifest: ${pythonRepr(String(relPath))}`)
  if (typeof relPath !== 'string' || !relPath || relPath.startsWith('/')) {
    throw invalid()
  }
  const parts = relPath.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..' || part.includes('\0'))) {
    throw invalid()
  }
  return parts
}

async function uniqueDir(parent: string, stamp: string): Promise<string> {
  for (let index = 0; ; index++) {
    const candidate = join(parent, index === 0 ? stamp : `${stamp}_${index}`)
    try {
      await mkdir(candidate, { mode: PRIVATE_DIR_MODE })
      return candidate
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') {
        throw error
      }
    }
  }
}

async function snapshotEntry(
  snapshot: string,
  root: string,
  parts: PathParts
): Promise<SnapshotEntry> {
  const path = join(root, ...parts)
  const base = { rel_path: rel(parts), abs_path: path }
  const loaded = (await regularFileOrNone(path)) === null ? null : await readRegularFile(path)
  if (loaded === null) {
    return { ...base, existed: false, sha256: null, backup_rel_path: null }
  }
  const backupParts = [SNAPSHOT_FILES_DIR, ...parts]
  const dir = await ensureDirs(snapshot, backupParts.slice(0, -1))
  await atomicWrite(join(dir, parts.at(-1)!), loaded.data, loaded.mtimeSec)
  return {
    ...base,
    existed: true,
    sha256: sha256Hex(loaded.data),
    mtime: loaded.mtimeSec,
    backup_rel_path: rel(backupParts)
  }
}

/** Back up every touched path under `<configDir>/backups/<stamp>[_N]/` and write its manifest. */
export async function createSnapshot(
  configDir: string,
  stamp: string,
  operation: string,
  root: string,
  prefer: string,
  touched: readonly PathParts[],
  createdDirs: readonly PathParts[]
): Promise<string> {
  const backups = join(configDir, BACKUPS_DIR)
  await mkdir(backups, { recursive: true, mode: PRIVATE_DIR_MODE })
  const snapshot = await uniqueDir(backups, stamp)
  const entries: SnapshotEntry[] = []
  for (const parts of touched) {
    entries.push(await snapshotEntry(snapshot, root, parts))
  }
  const manifest: SnapshotManifest = {
    timestamp: snapshot.slice(backups.length + 1),
    created_at: utcNowIso(),
    operation,
    target_home: root,
    prefer,
    entries,
    created_dirs: createdDirs.map(rel)
  }
  const payload = `${pythonJsonDumps(manifest, { indent: 2 })}\n`
  await atomicWrite(join(snapshot, SNAPSHOT_MANIFEST_FILE), Buffer.from(payload, 'utf8'))
  return snapshot
}

function sortKey(name: string): [string, number] {
  const sep = name.indexOf('_')
  const suffix = sep !== -1 ? name.slice(sep + 1) : ''
  return [sep !== -1 ? name.slice(0, sep) : name, /^\d+$/.test(suffix) ? Number(suffix) : 0]
}

/** Snapshots newest first; directories without a readable manifest are skipped. */
export async function listSnapshots(configDir: string): Promise<SnapshotSummary[]> {
  const backups = join(configDir, BACKUPS_DIR)
  let names: string[]
  try {
    names = await readdir(backups)
  } catch {
    return []
  }
  const snapshots: SnapshotSummary[] = []
  for (const name of names) {
    const path = join(backups, name)
    if (!(await lstat(path)).isDirectory()) {
      continue
    }
    const loaded = await readRegularFile(join(path, SNAPSHOT_MANIFEST_FILE))
    if (loaded === null) {
      continue
    }
    try {
      const manifest: unknown = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(loaded.data)
      )
      if (isPlainObject(manifest)) {
        snapshots.push({ name, path, manifest })
      }
    } catch {
      continue
    }
  }
  return snapshots.sort((a, b) => {
    const [left, right] = [sortKey(a.name), sortKey(b.name)]
    return left[0] === right[0] ? right[1] - left[1] : left[0] < right[0] ? 1 : -1
  })
}

export async function findSnapshot(
  configDir: string,
  name?: string | null
): Promise<SnapshotSummary> {
  const snapshots = await listSnapshots(configDir)
  if (snapshots.length === 0) {
    throw new UndoError(`no snapshots found in ${join(configDir, BACKUPS_DIR)}`)
  }
  if (!name) {
    return snapshots[0]
  }
  const found = snapshots.find((snapshot) => snapshot.name === name)
  if (!found) {
    throw new UndoError(`snapshot ${pythonRepr(name)} not found`)
  }
  return found
}

function isSnapshotEntry(value: unknown): value is SnapshotEntry {
  return isPlainObject(value) && typeof value.rel_path === 'string'
}

async function resolvedRoot(recorded: string): Promise<string> {
  try {
    return await realpath(recorded)
  } catch {
    return resolve(recorded)
  }
}

function validatedEntries(snapshot: SnapshotSummary, root: string): SnapshotEntry[] {
  const entries: unknown = snapshot.manifest.entries
  if (!Array.isArray(entries) || !entries.every(isSnapshotEntry)) {
    throw new UndoError(`snapshot ${snapshot.name} has an invalid manifest`)
  }
  for (const entry of entries) {
    const parts = safeParts(entry.rel_path)
    if (entry.abs_path !== join(root, ...parts)) {
      throw new UndoError(`manifest path mismatch for ${pythonRepr(String(entry.rel_path))}`)
    }
  }
  return entries
}

async function loadBackups(
  snapshot: SnapshotSummary,
  entries: readonly SnapshotEntry[]
): Promise<Map<string, Buffer>> {
  const blobs = new Map<string, Buffer>()
  for (const entry of entries) {
    if (!entry.existed) {
      continue
    }
    const expected = [SNAPSHOT_FILES_DIR, ...safeParts(entry.rel_path)]
    if (rel(safeParts(entry.backup_rel_path)) !== rel(expected)) {
      throw new UndoError(`unexpected backup path for ${pythonRepr(entry.rel_path)}`)
    }
    const loaded = await readRegularFile(join(snapshot.path, ...expected))
    if (loaded === null || sha256Hex(loaded.data) !== entry.sha256) {
      throw new UndoError(`backup copy of ${pythonRepr(entry.rel_path)} is missing or corrupt`)
    }
    blobs.set(entry.rel_path, loaded.data)
  }
  return blobs
}

async function removeCreatedDirs(root: string, createdDirs: unknown): Promise<void> {
  if (!Array.isArray(createdDirs)) {
    return
  }
  const all = createdDirs.map(safeParts).sort((a, b) => b.length - a.length)
  for (const parts of all) {
    const path = join(root, ...parts)
    try {
      if ((await lstat(path)).isDirectory() && (await readdir(path)).length === 0) {
        await rmdir(path)
      }
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') {
        throw error
      }
    }
  }
}

/** Verify every backup blob first, then restore pre-apply bytes and remove created files. */
export async function undoSnapshot(configDir: string, name?: string | null): Promise<UndoResult> {
  const snapshot = await findSnapshot(configDir, name)
  const recorded = snapshot.manifest.target_home
  if (typeof recorded !== 'string' || !isAbsolute(recorded)) {
    throw new UndoError(`snapshot ${snapshot.name} has no target_home`)
  }
  const root = await resolvedRoot(recorded)
  if (root !== recorded) {
    throw new UndoError(`target_home ${recorded} no longer resolves to itself; refusing undo`)
  }
  const entries = validatedEntries(snapshot, root)
  const blobs = await loadBackups(snapshot, entries)
  let restored = 0
  let removed = 0
  for (const entry of entries) {
    const parts = safeParts(entry.rel_path)
    const path = join(root, ...parts)
    if (entry.existed) {
      const dest = join(await ensureDirs(root, parts.slice(0, -1)), parts.at(-1)!)
      await regularFileOrNone(dest)
      await atomicWrite(dest, blobs.get(entry.rel_path)!, Number(entry.mtime))
      restored++
    } else if ((await regularFileOrNone(path)) !== null) {
      await unlink(path)
      removed++
    }
  }
  await removeCreatedDirs(root, snapshot.manifest.created_dirs)
  const failures = await verifyUndo(root, entries)
  if (failures.length > 0) {
    throw new UndoError(`post-undo verification failed for: ${failures.join(', ')}`)
  }
  return { snapshot: snapshot.name, targetHome: root, restored, removed, verified: entries.length }
}
