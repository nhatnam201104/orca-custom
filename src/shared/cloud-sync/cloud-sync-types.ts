import type { PREFER_MODES, SYNC_SCOPES } from './cloud-sync-constants'

export type SyncScope = (typeof SYNC_SCOPES)[number]
export type PreferMode = (typeof PREFER_MODES)[number]
export type PathParts = readonly string[]

/** Remote identity of a synced file; scope/owner/path mirror the Python tuple key. */
export type FileKey = { readonly scope: string; readonly owner: string; readonly path: string }

export type SyncItem = FileKey & {
  readonly data: Uint8Array
  /** Seconds since the epoch (float), as Python's st_mtime. */
  readonly mtimeSec: number
  readonly sha256: string
}

/** A row of `sync_files` as returned by PostgREST; columns depend on the select list. */
export type RemoteSyncRow = {
  scope: string
  owner: string
  path: string
  sha256?: string
  deleted?: boolean
  ciphertext?: string
  nonce?: string
  updated_at?: string
  updated_by_device?: string
  [column: string]: unknown
}

export type Comparison = {
  readonly localOnly: readonly FileKey[]
  readonly remoteOnly: readonly FileKey[]
  readonly identical: readonly FileKey[]
  readonly differing: readonly FileKey[]
}

export type PushPlan = {
  readonly uploads: readonly SyncItem[]
  readonly deletions: readonly FileKey[]
  readonly unchanged: number
  readonly remoteOnly: readonly FileKey[]
  readonly comparison: Comparison
}

export type RemoteFile = {
  readonly key: FileKey
  readonly parts: PathParts
  readonly data: Uint8Array
  readonly sha256: string
  readonly remoteTs: number
}

export type LocalFile = { readonly data: Uint8Array; readonly mtimeSec: number }

export type SyncDownPlan = {
  /** Absolute resolved directory every `parts` path is relative to. */
  readonly root: string
  readonly comparison: Comparison
  readonly remote: ReadonlyMap<string, RemoteFile>
  readonly local: ReadonlyMap<string, LocalFile>
}

export type FileWrite = {
  readonly parts: PathParts
  readonly data: Uint8Array
  readonly mtimeSec: number
}

export type ApplyResult = { readonly filesWritten: number; readonly snapshot: string | null }

export type SnapshotEntry = {
  rel_path: string
  abs_path: string
  existed: boolean
  sha256: string | null
  backup_rel_path: string | null
  mtime?: number
}

/** On-disk snapshot manifest; snake_case keys match Python `orca_sync.backups`. */
export type SnapshotManifest = {
  timestamp: string
  created_at: string
  operation: string
  target_home: string
  prefer: string
  entries: SnapshotEntry[]
  created_dirs: string[]
}

export type SnapshotSummary = {
  readonly name: string
  readonly path: string
  readonly manifest: Record<string, unknown>
}

export type UndoResult = {
  readonly snapshot: string
  readonly targetHome: string
  readonly restored: number
  readonly removed: number
  readonly verified: number
}

export type SyncVersionEntry = {
  version: number
  created_at?: string
  deleted: boolean
  sha256: string | null
  updated_by_device?: string | null
  ciphertext?: string
  nonce?: string
}

export type SyncCounts = Readonly<Record<string, number>>

/** `<configDir>/state.json`; Python owns the first four keys, Orca adds the `last_*` status keys. */
export type CloudSyncState = {
  readonly paused: boolean
  readonly paused_at: string | null
  readonly paused_reason: string | null
  readonly adopted_homes: Readonly<Record<string, string>>
  readonly last_sync_at?: string | null
  readonly last_sync_action?: string | null
  readonly last_sync_counts?: SyncCounts | null
  readonly last_error?: string | null
}

export type CloudSyncConfig = {
  readonly supabaseUrl: string
  readonly publishableKey: string
  readonly email: string
  readonly deviceName: string
}

export type CloudSyncAuthSession = {
  readonly userId: string
  readonly email: string | null
  readonly accessToken: string
  readonly refreshToken: string
  /** Seconds since the epoch, or null when the server omitted it. */
  readonly expiresAt: number | null
}

export class CloudSyncError extends Error {
  constructor(message: string) {
    super(message)
    this.name = new.target.name
  }
}
export class RecoveryKeyError extends CloudSyncError {}
export class DecryptionError extends CloudSyncError {}
export class PathRejectedError extends CloudSyncError {}
export class ScanError extends CloudSyncError {}
export class SupabaseError extends CloudSyncError {}
export class MissingTableError extends SupabaseError {}
export class RestoreError extends CloudSyncError {}
export class UndoError extends CloudSyncError {}
export class RollbackError extends CloudSyncError {}
export class StateError extends CloudSyncError {}
export class UnsafeFilesystemError extends CloudSyncError {}
export class SecretVaultError extends CloudSyncError {}
