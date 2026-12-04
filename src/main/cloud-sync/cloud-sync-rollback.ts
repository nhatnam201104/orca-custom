// Version listing and rollback via `sync_file_versions` (port of Python `orca_sync.rollback`).
import {
  BOT_JSON,
  BOT_SCOPE,
  REMOTE_META_COLUMNS,
  ROLLBACK_MIGRATION_HINT,
  VERSION_FULL_COLUMNS,
  VERSION_LIST_COLUMNS
} from '../../shared/cloud-sync/cloud-sync-constants'
import {
  compareFileKeys,
  fileKeyId,
  parseFileKey,
  validateBotJson,
  validateItem
} from '../../shared/cloud-sync/cloud-sync-filters-pure'
import { pythonRepr } from '../../shared/cloud-sync/cloud-sync-python-json'
import { utcNowIso } from '../../shared/cloud-sync/cloud-sync-time'
import {
  DecryptionError,
  MissingTableError,
  RollbackError,
  type FileKey,
  type RemoteSyncRow,
  type SyncVersionEntry
} from '../../shared/cloud-sync/cloud-sync-types'
import { aadFor, decrypt, sha256Hex } from './cloud-sync-crypto'
import { rowKey, tombstoneRow, type SyncFileRow } from './cloud-sync-engine'
import { errorMessage } from './cloud-sync-fsutil'
import type { VersionedRemote } from './cloud-sync-remote'

const keyLabel = (key: FileKey): string => `${key.scope}/${key.owner}/${key.path}`

function matches(row: RemoteSyncRow, spec: string, scope?: string, owner?: string): boolean {
  if ((scope && row.scope !== scope) || (owner && row.owner !== owner)) {
    return false
  }
  return spec === keyLabel(rowKey(row)) || spec === row.path
}

/** Resolve `scope/owner/path` or a bare path to exactly one synced file key. */
export function resolveRemoteFile(
  rows: readonly RemoteSyncRow[],
  spec: string,
  scope?: string,
  owner?: string
): FileKey {
  const ids = new Set(
    rows.filter((row) => matches(row, spec, scope, owner)).map((row) => fileKeyId(rowKey(row)))
  )
  const candidates = [...ids].map(parseFileKey).sort(compareFileKeys)
  if (candidates.length === 0) {
    throw new RollbackError(`no synced file matches ${pythonRepr(spec)}`)
  }
  if (candidates.length > 1) {
    const listing = candidates.map(keyLabel).join(', ')
    throw new RollbackError(
      `${pythonRepr(spec)} is ambiguous; pick a scope/owner or one of: ${listing}`
    )
  }
  return candidates[0]
}

export async function findRemoteFile(
  remote: VersionedRemote,
  spec: string,
  scope?: string,
  owner?: string
): Promise<FileKey> {
  return resolveRemoteFile(await remote.listFiles(REMOTE_META_COLUMNS), spec, scope, owner)
}

export async function listFileVersions(
  remote: VersionedRemote,
  fileKey: FileKey,
  columns: readonly string[] = VERSION_LIST_COLUMNS,
  version?: number
): Promise<SyncVersionEntry[]> {
  try {
    return await remote.listVersions(fileKey, columns, version)
  } catch (error) {
    if (error instanceof MissingTableError) {
      throw new RollbackError(ROLLBACK_MIGRATION_HINT)
    }
    throw error
  }
}

function verifiedRow(
  key: Uint8Array,
  fileKey: FileKey,
  chosen: SyncVersionEntry,
  label: string,
  device: string,
  now: string
): SyncFileRow {
  const ciphertext = String(chosen.ciphertext ?? '')
  const nonce = String(chosen.nonce ?? '')
  let data: Buffer
  try {
    data = decrypt(key, ciphertext, nonce, aadFor(fileKey.scope, fileKey.owner, fileKey.path))
  } catch (error) {
    throw new DecryptionError(`${label}: ${errorMessage(error)}`)
  }
  if (sha256Hex(data) !== chosen.sha256) {
    throw new RollbackError(`${label}: sha256 mismatch after decryption`)
  }
  if (fileKey.scope === BOT_SCOPE && fileKey.path === BOT_JSON) {
    const reason = validateBotJson(data)
    if (reason !== null) {
      throw new RollbackError(`${label}: unsafe ${BOT_JSON} (${reason})`)
    }
  }
  return {
    ...fileKey,
    ciphertext,
    nonce,
    sha256: chosen.sha256,
    deleted: false,
    updated_at: now,
    updated_by_device: device
  }
}

/** Verify the chosen version with the local key, then make it current in sync_files. */
export async function rollbackFileToVersion(
  remote: VersionedRemote,
  key: Uint8Array,
  fileKey: FileKey,
  version: number,
  device: string
): Promise<SyncVersionEntry> {
  validateItem(fileKey.scope, fileKey.owner, fileKey.path)
  const label = keyLabel(fileKey)
  const rows = await listFileVersions(remote, fileKey, VERSION_FULL_COLUMNS, version)
  if (rows.length === 0) {
    throw new RollbackError(`version ${version} not found for ${label}`)
  }
  const chosen = rows[0]
  const now = utcNowIso()
  const row = chosen.deleted
    ? tombstoneRow(fileKey, device, now)
    : verifiedRow(key, fileKey, chosen, `${label} v${version}`, device, now)
  await remote.upsertFiles([row])
  await remote.insertLog(device, 'rollback', { version, rolled_back: 1 })
  return chosen
}
