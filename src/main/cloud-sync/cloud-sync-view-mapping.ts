// Engine plans and records reduced to what the Settings UI shows: keys, labels and counts, never
// file contents, absolute snapshot paths or per-file manifest entries.
import { basename } from 'node:path'
import { cloudSyncFileEntries } from '../../shared/cloud-sync/cloud-sync-file-entry'
import type {
  CloudSyncPushPreview,
  CloudSyncPushResult,
  CloudSyncRestorePreview,
  CloudSyncSnapshotView,
  CloudSyncVersionListResult,
  CloudSyncVersionRow
} from '../../shared/cloud-sync/cloud-sync-ipc-types'
import { VERSION_LIST_COLUMNS } from '../../shared/cloud-sync/cloud-sync-constants'
import {
  MissingTableError,
  type FileKey,
  type PushPlan,
  type SnapshotSummary,
  type SyncDownPlan,
  type SyncVersionEntry
} from '../../shared/cloud-sync/cloud-sync-types'
import type { VersionedRemote } from './cloud-sync-remote'

const SHA_PREFIX_CHARS = 12

const VERSION_HISTORY_UNAVAILABLE =
  'Version history is not enabled on this Supabase project yet: apply the sync_file_versions ' +
  'migration (sql/001_sync_file_versions.sql) first.'

const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)

export function snapshotView(snapshot: SnapshotSummary): CloudSyncSnapshotView {
  const { manifest } = snapshot
  return {
    name: snapshot.name,
    createdAt: textOrNull(manifest.created_at),
    operation: textOrNull(manifest.operation),
    prefer: textOrNull(manifest.prefer),
    fileCount: Array.isArray(manifest.entries) ? manifest.entries.length : 0
  }
}

export function pushPreview(
  plan: PushPlan,
  totalLocalCount: number,
  warnings: readonly string[]
): CloudSyncPushPreview {
  return {
    added: cloudSyncFileEntries(plan.comparison.localOnly),
    updated: cloudSyncFileEntries(plan.comparison.differing),
    deletions: cloudSyncFileEntries(plan.deletions),
    remoteOnly: cloudSyncFileEntries(plan.remoteOnly),
    unchangedCount: plan.unchanged,
    totalLocalCount,
    warnings
  }
}

export function pushResult(plan: PushPlan): CloudSyncPushResult {
  return {
    uploaded: plan.uploads.length,
    deleted: plan.deletions.length,
    unchanged: plan.unchanged,
    remoteOnly: plan.remoteOnly.length,
    total: plan.uploads.length + plan.unchanged
  }
}

export function restorePreview(plan: SyncDownPlan): CloudSyncRestorePreview {
  const { comparison } = plan
  return {
    localOnly: cloudSyncFileEntries(comparison.localOnly),
    remoteOnly: cloudSyncFileEntries(comparison.remoteOnly),
    identical: cloudSyncFileEntries(comparison.identical),
    differing: cloudSyncFileEntries(comparison.differing),
    totalRemoteCount: plan.remote.size
  }
}

export function snapshotName(snapshotPath: string | null): string | null {
  return snapshotPath === null ? null : basename(snapshotPath)
}

export function versionRow(entry: SyncVersionEntry): CloudSyncVersionRow {
  return {
    version: entry.version,
    createdAt: entry.created_at ?? '',
    deleted: entry.deleted === true,
    sha256Prefix: (entry.sha256 ?? '').slice(0, SHA_PREFIX_CHARS),
    updatedByDevice: entry.updated_by_device ?? null
  }
}

/** A file's server-side versions; a server without the history table reads as unavailable. */
export async function versionHistory(
  remote: VersionedRemote,
  fileKey: FileKey
): Promise<CloudSyncVersionListResult> {
  try {
    const rows = await remote.listVersions(fileKey, VERSION_LIST_COLUMNS)
    return { available: true, versions: rows.map(versionRow) }
  } catch (error) {
    if (error instanceof MissingTableError) {
      return { available: false, reason: VERSION_HISTORY_UNAVAILABLE, versions: [] }
    }
    throw error
  }
}
