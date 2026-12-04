// Local/remote comparison and push execution (port of Python `orca_sync.sync_engine`).
import { REMOTE_META_COLUMNS, SYNC_BATCH_SIZE } from '../../shared/cloud-sync/cloud-sync-constants'
import { compareHashes, fileKeyId } from '../../shared/cloud-sync/cloud-sync-filters-pure'
import { isoUtc, utcNowIso } from '../../shared/cloud-sync/cloud-sync-time'
import type {
  FileKey,
  PushPlan,
  RemoteSyncRow,
  SyncItem
} from '../../shared/cloud-sync/cloud-sync-types'
import { aadFor, encrypt } from './cloud-sync-crypto'
import type { Remote } from './cloud-sync-remote'

export type SyncFileRow = {
  scope: string
  owner: string
  path: string
  ciphertext: string
  nonce: string
  sha256: string
  deleted: boolean
  updated_at: string
  updated_by_device: string
}

export function rowKey(row: Pick<RemoteSyncRow, 'scope' | 'owner' | 'path'>): FileKey {
  return { scope: row.scope, owner: row.owner, path: row.path }
}

/** Plan uploads for new/changed items; tombstone remote-only rows only when prune is set. */
export function planPush(
  items: readonly SyncItem[],
  remoteRows: readonly RemoteSyncRow[],
  prune: boolean
): PushPlan {
  const active = new Map<string, string>()
  for (const row of remoteRows) {
    if (!row.deleted) {
      active.set(fileKeyId(rowKey(row)), String(row.sha256 ?? ''))
    }
  }
  const local = new Map(items.map((item) => [fileKeyId(item), item.sha256]))
  const comparison = compareHashes(local, active)
  const changed = new Set([...comparison.localOnly, ...comparison.differing].map(fileKeyId))
  const uploads = items.filter((item) => changed.has(fileKeyId(item)))
  return {
    uploads,
    deletions: prune ? comparison.remoteOnly : [],
    unchanged: items.length - uploads.length,
    remoteOnly: comparison.remoteOnly,
    comparison
  }
}

export function uploadRow(item: SyncItem, key: Uint8Array, device: string): SyncFileRow {
  const { ciphertext, nonce } = encrypt(key, item.data, aadFor(item.scope, item.owner, item.path))
  return {
    scope: item.scope,
    owner: item.owner,
    path: item.path,
    ciphertext,
    nonce,
    sha256: item.sha256,
    deleted: false,
    updated_at: isoUtc(item.mtimeSec),
    updated_by_device: device
  }
}

export function tombstoneRow(fileKey: FileKey, device: string, now: string): SyncFileRow {
  return {
    scope: fileKey.scope,
    owner: fileKey.owner,
    path: fileKey.path,
    ciphertext: '',
    nonce: '',
    sha256: '',
    deleted: true,
    updated_at: now,
    updated_by_device: device
  }
}

export function pushCounts(plan: PushPlan, total: number): Record<string, number> {
  return {
    uploaded: plan.uploads.length,
    deleted: plan.deletions.length,
    unchanged: plan.unchanged,
    remote_only: plan.remoteOnly.length,
    total
  }
}

/** Upload new/changed files in batches of 25, then log the push. */
export async function executePush(
  items: readonly SyncItem[],
  remote: Remote,
  key: Uint8Array,
  device: string,
  prune = false
): Promise<PushPlan> {
  const plan = planPush(items, await remote.listFiles(REMOTE_META_COLUMNS), prune)
  const now = utcNowIso()
  const rows = [
    ...plan.uploads.map((item) => uploadRow(item, key, device)),
    ...plan.deletions.map((fileKey) => tombstoneRow(fileKey, device, now))
  ]
  for (let start = 0; start < rows.length; start += SYNC_BATCH_SIZE) {
    await remote.upsertFiles(rows.slice(start, start + SYNC_BATCH_SIZE))
  }
  await remote.insertLog(device, 'push', pushCounts(plan, items.length))
  return plan
}
