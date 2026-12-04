// Sync-down: verify every remote file in memory, plan, then apply behind a snapshot (`restore.py`).
import { mkdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  BOT_JSON,
  BOT_SCOPE,
  CONFLICT_SUFFIX,
  PREFER_MODES,
  PRIVATE_DIR_MODE,
  REMOTE_SIDECAR_MARKER,
  RESTORE_COLUMNS
} from '../../shared/cloud-sync/cloud-sync-constants'
import {
  compareHashes,
  fileKeyId,
  relativeDestination,
  validateBotJson,
  validateItem,
  type DestinationLayout
} from '../../shared/cloud-sync/cloud-sync-filters-pure'
import { parseIsoTimestamp, runStamp } from '../../shared/cloud-sync/cloud-sync-time'
import {
  DecryptionError,
  RestoreError,
  UnsafeFilesystemError,
  type ApplyResult,
  type FileWrite,
  type LocalFile,
  type PathParts,
  type PreferMode,
  type RemoteFile,
  type RemoteSyncRow,
  type SyncDownPlan
} from '../../shared/cloud-sync/cloud-sync-types'
import { createSnapshot } from './cloud-sync-backups'
import { aadFor, decrypt, sha256Hex } from './cloud-sync-crypto'
import { rowKey } from './cloud-sync-engine'
import {
  atomicWrite,
  ensureDirs,
  errorMessage,
  missingDirs,
  readRegularFile,
  regularFileOrNone
} from './cloud-sync-fsutil'
import type { Remote } from './cloud-sync-remote'
import { scanLocalFiles, type ScanRoots } from './cloud-sync-scanner'

export type PlanSyncDownOptions = { readonly layout?: DestinationLayout }

async function resolveRoot(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    return resolve(path)
  }
}

function partsUnder(root: string, target: string, label: string): string[] {
  const rel = relative(root, resolve(target))
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new RestoreError(`${label} must be inside the home directory ${root}`)
  }
  return rel.split(sep)
}

/** Map the Orca bots root and config dir to paths relative to homeDir (lexically). */
export function layoutForRoots(roots: ScanRoots): DestinationLayout {
  const root = resolve(roots.homeDir)
  return {
    botsDir: partsUnder(root, roots.botsRoot, 'bots root'),
    mcpDir: partsUnder(root, roots.configDir, 'cloud sync config dir')
  }
}

function prepareRow(row: RemoteSyncRow, key: Uint8Array, layout: DestinationLayout): RemoteFile {
  const fileKey = rowKey(row)
  const label = `${fileKey.scope}:${fileKey.owner}:${fileKey.path}`
  const segments = validateItem(fileKey.scope, fileKey.owner, fileKey.path)
  let data: Buffer
  try {
    data = decrypt(
      key,
      String(row.ciphertext),
      String(row.nonce),
      aadFor(fileKey.scope, fileKey.owner, fileKey.path)
    )
  } catch (error) {
    throw new DecryptionError(`${label}: ${errorMessage(error)}`)
  }
  if (sha256Hex(data) !== row.sha256) {
    throw new RestoreError(`${label}: sha256 mismatch after decryption`)
  }
  if (fileKey.scope === BOT_SCOPE && fileKey.path === BOT_JSON) {
    const reason = validateBotJson(data)
    if (reason !== null) {
      throw new RestoreError(`${label}: unsafe ${BOT_JSON} (${reason})`)
    }
  }
  const remoteTs = parseIsoTimestamp(row.updated_at)
  if (remoteTs === null) {
    throw new RestoreError(`${label}: invalid updated_at timestamp`)
  }
  return {
    key: fileKey,
    parts: relativeDestination(fileKey.scope, fileKey.owner, segments, layout),
    data,
    sha256: row.sha256,
    remoteTs
  }
}

async function readLocal(path: string): Promise<LocalFile | null> {
  if ((await regularFileOrNone(path)) === null) {
    return null
  }
  const loaded = await readRegularFile(path)
  if (loaded === null) {
    throw new UnsafeFilesystemError(`refusing to touch non-regular file ${path}`)
  }
  return loaded
}

/** Decrypt and verify every active remote row, then classify against local files. Writes nothing. */
export async function planSyncDown(
  remote: Remote,
  key: Uint8Array,
  roots: ScanRoots,
  options: PlanSyncDownOptions = {}
): Promise<SyncDownPlan> {
  const root = await resolveRoot(roots.homeDir)
  const layout = options.layout ?? layoutForRoots(roots)
  const rows = await remote.listFiles(RESTORE_COLUMNS, true)
  const files = new Map<string, RemoteFile>()
  for (const row of rows) {
    const file = prepareRow(row, key, layout)
    files.set(fileKeyId(file.key), file)
  }
  const local = new Map<string, LocalFile>()
  for (const [id, file] of files) {
    await missingDirs(root, file.parts.slice(0, -1))
    const localFile = await readLocal(join(root, ...file.parts))
    if (localFile !== null) {
      local.set(id, localFile)
    }
  }
  const localHashes = new Map<string, string>()
  for (const item of await scanLocalFiles(roots)) {
    const id = fileKeyId(item)
    if (!files.has(id)) {
      localHashes.set(id, item.sha256)
    }
  }
  for (const [id, file] of local) {
    localHashes.set(id, sha256Hex(file.data))
  }
  const remoteHashes = new Map([...files].map(([id, file]) => [id, file.sha256]))
  return { root, comparison: compareHashes(localHashes, remoteHashes), remote: files, local }
}

function sibling(parts: PathParts, suffix: string): string[] {
  return [...parts.slice(0, -1), parts.at(-1)! + suffix]
}

function differingWrites(
  remoteFile: RemoteFile,
  localFile: LocalFile,
  prefer: PreferMode,
  stamp: string
): FileWrite[] {
  const remoteWrite = {
    parts: remoteFile.parts,
    data: remoteFile.data,
    mtimeSec: remoteFile.remoteTs
  }
  if (prefer === 'local') {
    const sidecar = sibling(remoteFile.parts, `${REMOTE_SIDECAR_MARKER}${stamp}`)
    return [{ parts: sidecar, data: remoteFile.data, mtimeSec: remoteFile.remoteTs }]
  }
  if (prefer === 'remote') {
    return [remoteWrite]
  }
  const conflict = sibling(remoteFile.parts, CONFLICT_SUFFIX)
  if (remoteFile.remoteTs >= localFile.mtimeSec) {
    return [{ parts: conflict, data: localFile.data, mtimeSec: localFile.mtimeSec }, remoteWrite]
  }
  return [{ parts: conflict, data: remoteFile.data, mtimeSec: remoteFile.remoteTs }]
}

/** Writes for remote-only files plus per-mode handling of differing files; local-only untouched. */
export function buildSyncDownWrites(
  plan: SyncDownPlan,
  prefer: PreferMode,
  stamp: string
): FileWrite[] {
  if (!PREFER_MODES.some((mode) => mode === prefer)) {
    throw new RestoreError(`unknown prefer mode ${String(prefer)}`)
  }
  const writes: FileWrite[] = []
  for (const fileKey of plan.comparison.remoteOnly) {
    const file = plan.remote.get(fileKeyId(fileKey))!
    writes.push({ parts: file.parts, data: file.data, mtimeSec: file.remoteTs })
  }
  for (const fileKey of plan.comparison.differing) {
    const id = fileKeyId(fileKey)
    writes.push(...differingWrites(plan.remote.get(id)!, plan.local.get(id)!, prefer, stamp))
  }
  return writes
}

function uniqueParts(items: Iterable<PathParts>): PathParts[] {
  const seen = new Map<string, PathParts>()
  for (const parts of items) {
    const id = JSON.stringify(parts)
    if (!seen.has(id)) {
      seen.set(id, parts)
    }
  }
  return [...seen.values()]
}

/** Snapshot every affected path, then write atomically. localOnly files are never touched. */
export async function applySyncDown(
  plan: SyncDownPlan,
  prefer: PreferMode,
  configDir: string,
  operation: string,
  now: Date = new Date()
): Promise<ApplyResult> {
  const stamp = runStamp(now)
  const writes = buildSyncDownWrites(plan, prefer, stamp)
  if (writes.length === 0) {
    return { filesWritten: 0, snapshot: null }
  }
  const involved = plan.comparison.differing.map((k) => plan.remote.get(fileKeyId(k))!.parts)
  const touched = uniqueParts([...involved, ...writes.map((write) => write.parts)])
  for (const parts of touched) {
    await regularFileOrNone(join(plan.root, ...parts))
  }
  const created: PathParts[] = []
  for (const write of writes) {
    created.push(...(await missingDirs(plan.root, write.parts.slice(0, -1))))
  }
  const snapshot = await createSnapshot(
    configDir,
    stamp,
    operation,
    plan.root,
    prefer,
    touched,
    uniqueParts(created)
  )
  await mkdir(plan.root, { recursive: true, mode: PRIVATE_DIR_MODE })
  for (const write of writes) {
    const dest = join(await ensureDirs(plan.root, write.parts.slice(0, -1)), write.parts.at(-1)!)
    await regularFileOrNone(dest)
    await atomicWrite(dest, write.data, write.mtimeSec)
  }
  return { filesWritten: writes.length, snapshot }
}
