import type {
  FileKey,
  RemoteSyncRow,
  SyncVersionEntry
} from '../../shared/cloud-sync/cloud-sync-types'

/** The `sync_files` / `sync_log` surface push and restore need; satisfied by the Supabase client. */
export type Remote = {
  listFiles(columns: readonly string[], activeOnly?: boolean): Promise<RemoteSyncRow[]>
  upsertFiles(rows: readonly Record<string, unknown>[]): Promise<void>
  insertLog(device: string, action: string, detail: Record<string, number>): Promise<void>
}

/** Remote with the optional `sync_file_versions` history table. */
export type VersionedRemote = Remote & {
  listVersions(
    fileKey: FileKey,
    columns: readonly string[],
    version?: number
  ): Promise<SyncVersionEntry[]>
}
